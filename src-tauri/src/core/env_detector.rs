use crate::models::{DetectedJdk, EnvStatus};
use regex::Regex;
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn java_executable(java_home: &Path) -> PathBuf {
    if cfg!(windows) {
        java_home.join("bin").join("java.exe")
    } else {
        java_home.join("bin").join("java")
    }
}

pub fn keytool_executable(java_home: &Path) -> PathBuf {
    if cfg!(windows) {
        java_home.join("bin").join("keytool.exe")
    } else {
        java_home.join("bin").join("keytool")
    }
}

pub fn probe_java_version(java_home: &Path) -> Option<String> {
    let java_bin = java_executable(java_home);
    if !java_bin.is_file() {
        return None;
    }

    let mut cmd = Command::new(&java_bin);
    cmd.arg("-version");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().ok()?;
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    let re = Regex::new(r#"version\s+"([^"]+)""#).ok()?;
    if let Some(caps) = re.captures(&combined) {
        return Some(caps[1].to_string());
    }

    combined
        .lines()
        .find(|l| !l.trim().is_empty())
        .map(|s| s.trim().to_string())
}

fn push_jdk_candidate(
    candidates: &mut Vec<DetectedJdk>,
    seen: &mut HashSet<PathBuf>,
    path: PathBuf,
    source: &str,
) {
    if !path.is_dir() {
        return;
    }
    let canonical = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
    if !seen.insert(canonical.clone()) {
        return;
    }
    if let Some(version) = probe_java_version(&path) {
        candidates.push(DetectedJdk {
            path: path.to_string_lossy().to_string(),
            version,
            source: source.to_string(),
        });
    }
}

fn collect_jdks(custom_java_home: Option<&str>, toolchains_dir: Option<&Path>) -> Vec<DetectedJdk> {
    let mut list = Vec::new();
    let mut seen = HashSet::new();

    // 1. Custom user override
    if let Some(custom) = custom_java_home {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            push_jdk_candidate(&mut list, &mut seen, PathBuf::from(trimmed), "自定义配置");
        }
    }

    // 1.5 Portable JDKs installed by Android Packer
    if let Some(tc_dir) = toolchains_dir {
        if let Ok(entries) = fs::read_dir(tc_dir) {
            let mut dirs_vec: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_dir()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.starts_with("jdk-") && !n.ends_with("-staging"))
                })
                .collect();
            dirs_vec.sort();
            dirs_vec.reverse();
            let java_bin_name = if cfg!(windows) { "java.exe" } else { "java" };
            for jdk_root in dirs_vec {
                for entry in walkdir::WalkDir::new(&jdk_root).max_depth(5).into_iter().flatten() {
                    if entry.file_type().is_file()
                        && entry.file_name() == java_bin_name
                        && entry
                            .path()
                            .parent()
                            .and_then(|p| p.file_name())
                            .and_then(|n| n.to_str())
                            == Some("bin")
                    {
                        if let Some(home) = entry.path().parent().and_then(|b| b.parent()) {
                            push_jdk_candidate(
                                &mut list,
                                &mut seen,
                                home.to_path_buf(),
                                "内置便携 JDK",
                            );
                            break;
                        }
                    }
                }
            }
        }
    }

    // 2. JAVA_HOME env var
    if let Ok(java_home) = env::var("JAVA_HOME") {
        let trimmed = java_home.trim();
        if !trimmed.is_empty() {
            push_jdk_candidate(
                &mut list,
                &mut seen,
                PathBuf::from(trimmed),
                "环境变量 JAVA_HOME",
            );
        }
    }

    // 3. macOS standard paths
    #[cfg(target_os = "macos")]
    {
        // Android Studio bundled JBR
        push_jdk_candidate(
            &mut list,
            &mut seen,
            PathBuf::from("/Applications/Android Studio.app/Contents/jbr/Contents/Home"),
            "Android Studio JBR",
        );

        // User-level Android Studio via JetBrains Toolbox or ~/Applications
        if let Some(home) = dirs::home_dir() {
            push_jdk_candidate(
                &mut list,
                &mut seen,
                home.join("Applications/Android Studio.app/Contents/jbr/Contents/Home"),
                "Android Studio JBR",
            );

            // SDKMAN
            let sdkman_java = home.join(".sdkman/candidates/java");
            if let Ok(entries) = fs::read_dir(&sdkman_java) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.file_name().and_then(|n| n.to_str()) != Some("current") {
                        push_jdk_candidate(&mut list, &mut seen, p, "SDKMAN");
                    }
                }
            }
        }

        // /Library/Java/JavaVirtualMachines
        if let Ok(entries) = fs::read_dir("/Library/Java/JavaVirtualMachines") {
            let mut dirs_vec: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
            dirs_vec.sort();
            dirs_vec.reverse();
            for entry in dirs_vec {
                let home = entry.join("Contents/Home");
                push_jdk_candidate(&mut list, &mut seen, home, "系统 JVM");
            }
        }

        // Homebrew OpenJDK (Apple Silicon & Intel)
        for brew_root in ["/opt/homebrew/opt", "/usr/local/opt"] {
            if let Ok(entries) = fs::read_dir(brew_root) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with("openjdk") {
                        let home = entry.path().join("libexec/openjdk.jdk/Contents/Home");
                        push_jdk_candidate(&mut list, &mut seen, home, "Homebrew OpenJDK");
                    }
                }
            }
        }
    }

    // 4. Windows standard paths
    #[cfg(target_os = "windows")]
    {
        push_jdk_candidate(
            &mut list,
            &mut seen,
            PathBuf::from(r"C:\Program Files\Android\Android Studio\jbr"),
            "Android Studio JBR",
        );

        let roots = [
            (r"C:\Program Files\Java", "系统 Java"),
            (r"C:\Program Files\Eclipse Adoptium", "Eclipse Adoptium"),
            (r"C:\Program Files\Microsoft", "Microsoft OpenJDK"),
            (r"C:\Program Files\Zulu", "Azul Zulu"),
            (r"C:\Program Files\Amazon Corretto", "Amazon Corretto"),
        ];

        for (root, source) in roots {
            if let Ok(entries) = fs::read_dir(root) {
                let mut dirs_vec: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
                dirs_vec.sort();
                dirs_vec.reverse();
                for entry in dirs_vec {
                    push_jdk_candidate(&mut list, &mut seen, entry, source);
                }
            }
        }
    }

    // 5. Linux fallback
    #[cfg(target_os = "linux")]
    {
        if let Ok(entries) = fs::read_dir("/usr/lib/jvm") {
            for entry in entries.flatten() {
                push_jdk_candidate(&mut list, &mut seen, entry.path(), "系统 JVM");
            }
        }
    }

    // 6. PATH fallback via `which java` / `where java`
    let lookup_cmd = if cfg!(windows) { "where" } else { "which" };
    let mut cmd = Command::new(lookup_cmd);
    cmd.arg("java");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(out) = cmd.output() {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                let p = PathBuf::from(line.trim());
                if let Ok(resolved) = fs::canonicalize(&p) {
                    if let Some(java_home) = resolved.parent().and_then(|bin| bin.parent()) {
                        push_jdk_candidate(&mut list, &mut seen, java_home.to_path_buf(), "PATH");
                    }
                }
            }
        }
    }

    list
}

pub fn read_local_properties_sdk(project_path: &Path) -> Option<String> {
    let props_path = project_path.join("local.properties");
    let content = fs::read_to_string(props_path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('#') || trimmed.is_empty() {
            continue;
        }
        if let Some(val) = trimmed.strip_prefix("sdk.dir=") {
            let unescaped = unescape_java_properties(val.trim());
            if !unescaped.is_empty() {
                return Some(unescaped);
            }
        }
    }
    None
}

fn unescape_java_properties(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(next) = chars.next() {
                result.push(next);
            }
        } else {
            result.push(c);
        }
    }
    result
}

fn detect_android_sdk(
    custom_android_sdk: Option<&str>,
    project_path: Option<&Path>,
    toolchains_dir: Option<&Path>,
) -> (Option<String>, Option<String>) {
    // 1. Custom override
    if let Some(custom) = custom_android_sdk {
        let trimmed = custom.trim();
        if !trimmed.is_empty() && Path::new(trimmed).is_dir() {
            return (Some(trimmed.to_string()), Some("自定义配置".to_string()));
        }
    }

    // 1.5 Portable Android SDK installed by Android Packer
    if let Some(tc_dir) = toolchains_dir {
        let portable_sdk = tc_dir.join("android-sdk");
        if portable_sdk.join("cmdline-tools").is_dir() {
            return (
                Some(portable_sdk.to_string_lossy().to_string()),
                Some("内置便携 Android SDK".to_string()),
            );
        }
    }

    // 2. Project local.properties
    if let Some(proj) = project_path {
        if let Some(sdk) = read_local_properties_sdk(proj) {
            if Path::new(&sdk).is_dir() {
                return (Some(sdk), Some("项目 local.properties".to_string()));
            }
        }
    }

    // 3. Environment variables
    for var_name in ["ANDROID_HOME", "ANDROID_SDK_ROOT"] {
        if let Ok(val) = env::var(var_name) {
            let trimmed = val.trim();
            if !trimmed.is_empty() && Path::new(trimmed).is_dir() {
                return (
                    Some(trimmed.to_string()),
                    Some(format!("环境变量 {}", var_name)),
                );
            }
        }
    }

    // 4. OS default paths
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        let sdk = home.join("Library/Android/sdk");
        if sdk.is_dir() {
            return (
                Some(sdk.to_string_lossy().to_string()),
                Some("macOS 默认路径".to_string()),
            );
        }
    }

    #[cfg(target_os = "windows")]
    if let Some(local_app_data) = dirs::data_local_dir() {
        let sdk = local_app_data.join("Android").join("Sdk");
        if sdk.is_dir() {
            return (
                Some(sdk.to_string_lossy().to_string()),
                Some("Windows 默认路径".to_string()),
            );
        }
    }

    #[cfg(target_os = "linux")]
    if let Some(home) = dirs::home_dir() {
        let sdk = home.join("Android/Sdk");
        if sdk.is_dir() {
            return (
                Some(sdk.to_string_lossy().to_string()),
                Some("Linux 默认路径".to_string()),
            );
        }
    }

    (None, None)
}

fn detect_flutter(custom_flutter_sdk: Option<&str>) -> (Option<String>, Option<String>, Option<String>) {
    let bin_name = if cfg!(windows) { "flutter.bat" } else { "flutter" };

    let resolve_candidate = |raw: PathBuf| -> Option<PathBuf> {
        if raw.is_file() {
            return Some(raw);
        }
        let nested = raw.join("bin").join(bin_name);
        if nested.is_file() {
            return Some(nested);
        }
        let direct = raw.join(bin_name);
        if direct.is_file() {
            return Some(direct);
        }
        None
    };

    let mut candidates: Vec<(PathBuf, &str)> = Vec::new();

    if let Some(custom) = custom_flutter_sdk {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            if let Some(p) = resolve_candidate(PathBuf::from(trimmed)) {
                candidates.push((p, "自定义配置"));
            }
        }
    }

    if let Ok(fl_root) = env::var("FLUTTER_ROOT") {
        if let Some(p) = resolve_candidate(PathBuf::from(fl_root.trim())) {
            candidates.push((p, "环境变量 FLUTTER_ROOT"));
        }
    }

    // Standard OS paths (especially important on macOS GUI apps where ~/.zshrc PATH is absent)
    if let Some(home) = dirs::home_dir() {
        let common = [
            home.join("Documents/flutter"),
            home.join("development/flutter"),
            home.join("Developer/flutter"),
            home.join("flutter"),
            home.join("fvm/default"),
            home.join("sdks/flutter"),
        ];
        for dir in common {
            if let Some(p) = resolve_candidate(dir) {
                candidates.push((p, "本机 Flutter SDK"));
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        for brew_p in ["/opt/homebrew/bin/flutter", "/usr/local/bin/flutter"] {
            let p = PathBuf::from(brew_p);
            if p.is_file() {
                candidates.push((p, "Homebrew"));
            }
        }
        // Login shell lookup fallback for macOS Finder-launched apps
        if candidates.is_empty() {
            if let Ok(out) = Command::new("/bin/zsh")
                .args(["-lc", "command -v flutter"])
                .output()
            {
                if out.status.success() {
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !s.is_empty() && Path::new(&s).is_file() {
                        candidates.push((PathBuf::from(s), "Shell PATH"));
                    }
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        for win_dir in [r"C:\src\flutter", r"C:\flutter", r"C:\Tools\flutter"] {
            if let Some(p) = resolve_candidate(PathBuf::from(win_dir)) {
                candidates.push((p, "本机 Flutter SDK"));
            }
        }
    }

    // PATH fallback via which / where
    let lookup_cmd = if cfg!(windows) { "where" } else { "which" };
    let mut cmd = Command::new(lookup_cmd);
    cmd.arg("flutter");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            if let Some(first_line) = String::from_utf8_lossy(&out.stdout).lines().next() {
                let p = PathBuf::from(first_line.trim());
                if p.is_file() {
                    candidates.push((p, "PATH"));
                }
            }
        }
    }

    if let Some((bin_path, source)) = candidates.into_iter().next() {
        // Read Flutter version cleanly from <flutter_root>/version file (instant, <1ms, zero startup lag!)
        let version = bin_path
            .parent()
            .and_then(|b| b.parent())
            .and_then(|root| fs::read_to_string(root.join("version")).ok())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        return (
            Some(bin_path.to_string_lossy().to_string()),
            version,
            Some(source.to_string()),
        );
    }

    (None, None, None)
}

fn detect_xcode_and_pod() -> (Option<String>, Option<String>) {
    #[cfg(not(target_os = "macos"))]
    {
        (None, None)
    }

    #[cfg(target_os = "macos")]
    {
        let xcode_version = Command::new("xcodebuild")
            .arg("-version")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| {
                let s = String::from_utf8_lossy(&o.stdout);
                s.lines().next().map(|l| l.trim().to_string())
            });

        let pod_candidates = [
            "/opt/homebrew/bin/pod",
            "/usr/local/bin/pod",
            "/usr/bin/pod",
        ];
        let mut pod_path = pod_candidates
            .iter()
            .find(|p| Path::new(p).is_file())
            .map(|s| s.to_string());

        if pod_path.is_none() {
            if let Ok(out) = Command::new("/bin/zsh")
                .args(["-lc", "command -v pod"])
                .output()
            {
                if out.status.success() {
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !s.is_empty() && Path::new(&s).is_file() {
                        pod_path = Some(s);
                    }
                }
            }
        }

        (xcode_version, pod_path)
    }
}

pub fn detect_environment(
    custom_java_home: Option<&str>,
    custom_android_sdk: Option<&str>,
    custom_flutter_sdk: Option<&str>,
    project_path: Option<&Path>,
    toolchains_dir: Option<&Path>,
) -> EnvStatus {
    let detected_jdks = collect_jdks(custom_java_home, toolchains_dir);
    let active_jdk = detected_jdks.first();

    let (java_home, java_version, java_source, keytool_path) = match active_jdk {
        Some(jdk) => {
            let kt = keytool_executable(Path::new(&jdk.path));
            let kt_str = if kt.is_file() {
                Some(kt.to_string_lossy().to_string())
            } else {
                None
            };
            (
                Some(jdk.path.clone()),
                Some(jdk.version.clone()),
                Some(jdk.source.clone()),
                kt_str,
            )
        }
        None => (None, None, None, None),
    };

    let (android_sdk, android_sdk_source) =
        detect_android_sdk(custom_android_sdk, project_path, toolchains_dir);
    let (flutter_path, flutter_version, flutter_source) = detect_flutter(custom_flutter_sdk);
    let (xcode_version, pod_path) = detect_xcode_and_pod();

    let host_os = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
    .to_string();

    EnvStatus {
        java_home,
        java_version,
        java_source,
        keytool_path,
        android_sdk,
        android_sdk_source,
        detected_jdks,
        flutter_path,
        flutter_version,
        flutter_source,
        xcode_version,
        pod_path,
        host_os,
    }
}
