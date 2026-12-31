use crate::core::gradle_parser::scan_project as scan_android_only;
use crate::core::gradle_runner::ActiveBuild;
use crate::core::keystore_gen::decode_process_bytes;
use crate::models::{
    BuildArtifact, BuildFinishedEvent, BuildLogEvent, EnvStatus, FlutterBuildRequest,
    FlutterProjectMeta, IosBuildRequest, IosProjectMeta, IosSigningIdentity, ProjectInfo,
};
use chrono::Utc;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;
use walkdir::WalkDir;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn strip_ansi(input: &str) -> String {
    let re = Regex::new(r"\x1b\[[0-9;?]*[a-zA-Z]").unwrap();
    re.replace_all(input, "").into_owned()
}

fn split_shell_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut chars = input.chars().peekable();

    while let Some(c) = chars.next() {
        match c {
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '\\' if in_double => {
                if let Some(next) = chars.next() {
                    current.push(next);
                }
            }
            c if c.is_whitespace() && !in_single && !in_double => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn emit_log(app: &AppHandle, build_id: &str, stream: &str, line: String) {
    let _ = app.emit(
        "build:log",
        BuildLogEvent {
            build_id: build_id.to_string(),
            line,
            stream: stream.to_string(),
            timestamp: Utc::now().timestamp_millis(),
        },
    );
}

async fn pump_stream<R>(
    reader: R,
    app: AppHandle,
    build_id: String,
    stream_name: &'static str,
) where
    R: tokio::io::AsyncRead + Unpin,
{
    let mut buf_reader = BufReader::new(reader);
    let mut raw_buf = Vec::with_capacity(512);

    loop {
        raw_buf.clear();
        match buf_reader.read_until(b'\n', &mut raw_buf).await {
            Ok(0) => break,
            Ok(_) => {
                let decoded = decode_process_bytes(&raw_buf);
                let cleaned = strip_ansi(decoded.trim_end_matches(&['\r', '\n'][..]));
                emit_log(&app, &build_id, stream_name, cleaned);
            }
            Err(_) => break,
        }
    }
}

fn build_enriched_path(env_status: &EnvStatus) -> String {
    let sep = if cfg!(windows) { ";" } else { ":" };
    let mut parts: Vec<String> = Vec::new();

    if let Some(ref fl) = env_status.flutter_path {
        if let Some(parent) = Path::new(fl).parent() {
            parts.push(parent.to_string_lossy().to_string());
        }
    }
    if let Some(ref pod) = env_status.pod_path {
        if let Some(parent) = Path::new(pod).parent() {
            parts.push(parent.to_string_lossy().to_string());
        }
    }
    if let Some(ref jh) = env_status.java_home {
        parts.push(Path::new(jh).join("bin").to_string_lossy().to_string());
    }
    if cfg!(target_os = "macos") {
        for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
            parts.push(extra.to_string());
        }
    }
    if let Ok(cur) = std::env::var("PATH") {
        if !cur.is_empty() {
            parts.push(cur);
        }
    }

    parts.join(sep)
}

fn parse_pbxproj_team_and_bundle(xcodeproj: &Path) -> (Option<String>, Option<String>) {
    let pbx = xcodeproj.join("project.pbxproj");
    let Ok(content) = fs::read_to_string(pbx) else {
        return (None, None);
    };
    let team_re = Regex::new(r#"DEVELOPMENT_TEAM\s*=\s*"?([A-Z0-9]{10})"?;"#).unwrap();
    let bundle_re =
        Regex::new(r#"PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([A-Za-z0-9._-]+)"?;"#).unwrap();

    let team = team_re
        .captures(&content)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    let bundle = bundle_re
        .captures_iter(&content)
        .filter_map(|c| c.get(1).map(|m| m.as_str().to_string()))
        .find(|b| !b.contains("Tests") && !b.contains("UITests"));

    (team, bundle)
}

fn scan_xcscheme_names(container: &Path) -> Vec<String> {
    let dir = container.join("xcshareddata").join("xcschemes");
    let mut names = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("xcscheme") {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    names.push(stem.to_string());
                }
            }
        }
    }
    names
}

#[cfg(target_os = "macos")]
fn query_xcodebuild_list(
    workspace: Option<&Path>,
    xcodeproj: Option<&Path>,
) -> Option<(Vec<String>, Vec<String>)> {
    let mut cmd = std::process::Command::new("xcodebuild");
    cmd.args(["-list", "-json"]);
    if let Some(ws) = workspace {
        cmd.arg("-workspace").arg(ws);
    } else if let Some(proj) = xcodeproj {
        cmd.arg("-project").arg(proj);
    } else {
        return None;
    }

    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let json: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let container = json.get("workspace").or_else(|| json.get("project"))?;

    let schemes: Vec<String> = container
        .get("schemes")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    let configs: Vec<String> = container
        .get("configurations")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();

    Some((schemes, configs))
}

pub fn scan_ios_directory(dir: &Path) -> Option<IosProjectMeta> {
    if !dir.is_dir() {
        return None;
    }

    let mut workspace: Option<PathBuf> = None;
    let mut xcodeproj: Option<PathBuf> = None;

    if let Ok(entries) = fs::read_dir(dir) {
        let mut ws_list = Vec::new();
        let mut proj_list = Vec::new();
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let ext = p.extension().and_then(|e| e.to_str());
            if ext == Some("xcworkspace") {
                ws_list.push(p);
            } else if ext == Some("xcodeproj") {
                proj_list.push(p);
            }
        }
        ws_list.sort();
        proj_list.sort();
        // Prefer non-Pods workspace
        workspace = ws_list
            .iter()
            .find(|p| p.file_stem().and_then(|s| s.to_str()) != Some("Pods"))
            .cloned()
            .or_else(|| ws_list.into_iter().next());
        xcodeproj = proj_list
            .iter()
            .find(|p| p.file_stem().and_then(|s| s.to_str()) != Some("Pods"))
            .cloned()
            .or_else(|| proj_list.into_iter().next());
    }

    if workspace.is_none() && xcodeproj.is_none() {
        return None;
    }

    let has_podfile = dir.join("Podfile").is_file();
    let podfile_dir = if has_podfile {
        Some(dir.to_string_lossy().to_string())
    } else {
        None
    };

    let (detected_team_id, bundle_id) = xcodeproj
        .as_deref()
        .map(parse_pbxproj_team_and_bundle)
        .unwrap_or((None, None));

    let mut schemes: Vec<String> = Vec::new();
    let mut configurations: Vec<String> = vec!["Release".to_string(), "Debug".to_string()];

    #[cfg(target_os = "macos")]
    {
        if let Some((xc_schemes, xc_configs)) =
            query_xcodebuild_list(workspace.as_deref(), xcodeproj.as_deref())
        {
            if !xc_schemes.is_empty() {
                schemes = xc_schemes;
            }
            if !xc_configs.is_empty() {
                configurations = xc_configs;
            }
        }
    }

    if schemes.is_empty() {
        if let Some(ref ws) = workspace {
            schemes.extend(scan_xcscheme_names(ws));
        }
        if let Some(ref proj) = xcodeproj {
            for s in scan_xcscheme_names(proj) {
                if !schemes.contains(&s) {
                    schemes.push(s);
                }
            }
        }
    }

    if schemes.is_empty() {
        if let Some(stem) = xcodeproj
            .as_ref()
            .or(workspace.as_ref())
            .and_then(|p| p.file_stem())
            .and_then(|s| s.to_str())
        {
            schemes.push(stem.to_string());
        }
    }

    // Filter out CocoaPods dependency schemes if app schemes exist
    let non_pod_schemes: Vec<String> = schemes
        .iter()
        .filter(|s| !s.starts_with("Pods-") && !s.ends_with("Tests"))
        .cloned()
        .collect();
    if !non_pod_schemes.is_empty() {
        schemes = non_pod_schemes;
    }

    // Ensure Release appears first if present
    configurations.sort_by_key(|c| match c.to_ascii_lowercase().as_str() {
        "release" => 0,
        "debug" => 1,
        _ => 2,
    });

    Some(IosProjectMeta {
        workspace_path: workspace.map(|p| p.to_string_lossy().to_string()),
        xcodeproj_path: xcodeproj.map(|p| p.to_string_lossy().to_string()),
        has_podfile,
        podfile_dir,
        schemes,
        configurations,
        detected_team_id,
        bundle_id,
    })
}

fn parse_pubspec(root: &Path) -> Option<(String, Option<String>)> {
    let pubspec = root.join("pubspec.yaml");
    if !pubspec.is_file() {
        return None;
    }
    let content = fs::read_to_string(&pubspec).ok()?;
    // Verify this looks like a Flutter project
    let looks_flutter = content.contains("sdk: flutter")
        || content.contains("\nflutter:")
        || root.join("android").is_dir()
        || root.join("ios").is_dir();
    if !looks_flutter {
        return None;
    }

    let name_re = Regex::new(r"(?m)^name:\s*([A-Za-z0-9_.-]+)").ok()?;
    let ver_re = Regex::new(r"(?m)^version:\s*([^\s#]+)").ok()?;
    let pkg = name_re
        .captures(&content)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| {
            root.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("flutter_app")
                .to_string()
        });
    let version = ver_re
        .captures(&content)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    Some((pkg, version))
}

pub fn scan_any_project(project_path: &Path) -> Result<ProjectInfo, String> {
    if !project_path.is_dir() {
        return Err(format!("项目目录不存在: {}", project_path.display()));
    }

    // 1. Flutter project (pubspec.yaml + android/ or ios/)
    if let Some((pkg_name, version)) = parse_pubspec(project_path) {
        let android_dir = project_path.join("android");
        let ios_dir = project_path.join("ios");
        let has_android = android_dir.is_dir();
        let has_ios = ios_dir.is_dir();

        let android_info = if has_android {
            scan_android_only(&android_dir).ok()
        } else {
            None
        };

        let flavors: Vec<String> = android_info
            .as_ref()
            .and_then(|a| a.modules.first())
            .map(|m| m.flavors.iter().map(|f| f.name.clone()).collect())
            .unwrap_or_default();

        let ios_meta = if has_ios {
            scan_ios_directory(&ios_dir)
        } else {
            None
        };

        let name = project_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&pkg_name)
            .to_string();

        return Ok(ProjectInfo {
            name,
            path: project_path.to_string_lossy().to_string(),
            project_kind: "flutter".to_string(),
            has_gradlew: android_info.as_ref().is_some_and(|a| a.has_gradlew),
            gradle_wrapper_version: android_info
                .as_ref()
                .and_then(|a| a.gradle_wrapper_version.clone()),
            local_sdk_dir: android_info.as_ref().and_then(|a| a.local_sdk_dir.clone()),
            modules: android_info.map(|a| a.modules).unwrap_or_default(),
            ios: ios_meta.clone(),
            flutter: Some(FlutterProjectMeta {
                package_name: pkg_name,
                version,
                has_android,
                has_ios,
                flavors,
                ios_meta,
            }),
        });
    }

    // 2. Native Android Gradle project
    if let Ok(android_info) = scan_android_only(project_path) {
        return Ok(android_info);
    }

    // 3. Native iOS Xcode project (.xcworkspace / .xcodeproj)
    if let Some(ios_meta) = scan_ios_directory(project_path) {
        let name = project_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("iOS Project")
            .to_string();
        return Ok(ProjectInfo {
            name,
            path: project_path.to_string_lossy().to_string(),
            project_kind: "ios".to_string(),
            has_gradlew: false,
            gradle_wrapper_version: None,
            local_sdk_dir: None,
            modules: vec![],
            ios: Some(ios_meta),
            flutter: None,
        });
    }

    Err(
        "未识别到受支持的工程类型。请选择包含 gradlew（Android）、.xcodeproj/.xcworkspace（iOS）或 pubspec.yaml（Flutter）的项目根目录。"
            .to_string(),
    )
}

pub fn list_ios_signing_identities() -> Vec<IosSigningIdentity> {
    #[cfg(not(target_os = "macos"))]
    {
        return vec![];
    }

    #[cfg(target_os = "macos")]
    {
        let Ok(out) = std::process::Command::new("security")
            .args(["find-identity", "-v", "-p", "codesigning"])
            .output()
        else {
            return vec![];
        };

        let text = String::from_utf8_lossy(&out.stdout);
        let line_re = Regex::new(r#"^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)""#).unwrap();
        let team_re = Regex::new(r"\(([A-Z0-9]{10})\)\s*$").unwrap();

        let mut seen_names = HashSet::new();
        let mut results = Vec::new();

        for line in text.lines() {
            if let Some(caps) = line_re.captures(line) {
                let hash = caps[1].to_string();
                let name = caps[2].to_string();
                if !seen_names.insert(name.clone()) {
                    continue;
                }
                let team_id = team_re
                    .captures(&name)
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_string());
                let lower = name.to_ascii_lowercase();
                let kind = if lower.contains("development") || lower.contains("developer") {
                    "development"
                } else if lower.contains("distribution") {
                    "distribution"
                } else {
                    "other"
                }
                .to_string();

                results.push(IosSigningIdentity {
                    hash,
                    name,
                    team_id,
                    kind,
                });
            }
        }

        // Put development identities first since default export is development
        results.sort_by_key(|id| match id.kind.as_str() {
            "development" => 0,
            "distribution" => 1,
            _ => 2,
        });

        results
    }
}

fn scan_generic_artifacts(
    roots: &[(PathBuf, usize)],
    extensions: &[&str],
    build_start_ms: i64,
    include_xcarchive_dirs: bool,
) -> Vec<BuildArtifact> {
    let mut seen = HashSet::new();
    let mut all = Vec::new();

    for (root, max_depth) in roots {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(*max_depth).into_iter().flatten() {
            let path = entry.path();
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase());

            let is_xcarchive = include_xcarchive_dirs
                && entry.file_type().is_dir()
                && ext.as_deref() == Some("xcarchive");
            let is_target_file = entry.file_type().is_file()
                && ext.as_deref().is_some_and(|e| extensions.contains(&e));

            if !is_target_file && !is_xcarchive {
                continue;
            }

            let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
            if !seen.insert(canonical) {
                continue;
            }

            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);

            let size_bytes = if is_xcarchive {
                WalkDir::new(path)
                    .into_iter()
                    .flatten()
                    .filter(|e| e.file_type().is_file())
                    .filter_map(|e| e.metadata().ok().map(|m| m.len()))
                    .sum()
            } else {
                meta.len()
            };

            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("artifact")
                .to_string();

            all.push(BuildArtifact {
                file_name,
                file_path: path.to_string_lossy().to_string(),
                format: ext.unwrap_or_else(|| "file".to_string()),
                size_bytes,
                modified_at: modified_ms,
                version_name: None,
                version_code: None,
                variant_name: None,
            });
        }
    }

    all.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));

    let threshold = build_start_ms.saturating_sub(2500);
    let fresh: Vec<BuildArtifact> = all
        .iter()
        .filter(|a| a.modified_at >= threshold)
        .cloned()
        .collect();
    if !fresh.is_empty() {
        return fresh;
    }
    all.into_iter().take(4).collect()
}

async fn run_step_streaming(
    mut cmd: Command,
    app: &AppHandle,
    manager: &Arc<Mutex<HashMap<String, ActiveBuild>>>,
    build_id: &str,
    cancelled: &Arc<AtomicBool>,
) -> Result<Option<i32>, String> {
    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());

    #[cfg(unix)]
    unsafe {
        cmd.pre_exec(|| {
            libc::setpgid(0, 0);
            Ok(())
        });
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动构建子进程失败: {}", e))?;

    let pid = child
        .id()
        .ok_or_else(|| "无法获取构建子进程 PID".to_string())?;

    {
        let mut guard = manager.lock().map_err(|_| "内部状态锁异常".to_string())?;
        guard.insert(
            build_id.to_string(),
            ActiveBuild {
                pid,
                cancelled: cancelled.clone(),
            },
        );
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let out_handle = stdout.map(|s| {
        let a = app.clone();
        let id = build_id.to_string();
        tauri::async_runtime::spawn(async move {
            pump_stream(s, a, id, "stdout").await;
        })
    });

    let err_handle = stderr.map(|s| {
        let a = app.clone();
        let id = build_id.to_string();
        tauri::async_runtime::spawn(async move {
            pump_stream(s, a, id, "stderr").await;
        })
    });

    let wait_res = child.wait().await;
    if let Some(h) = out_handle {
        let _ = h.await;
    }
    if let Some(h) = err_handle {
        let _ = h.await;
    }

    match wait_res {
        Ok(status) => Ok(status.code()),
        Err(e) => Err(format!("等待子进程结束失败: {}", e)),
    }
}

fn generate_export_options_plist(export_method: &str, team_id: Option<&str>) -> String {
    let method = match export_method {
        "ad-hoc" => "ad-hoc",
        "app-store-connect" | "app-store" => "app-store-connect",
        "enterprise" => "enterprise",
        _ => "development",
    };

    let team_block = match team_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(tid) => format!(
            "\t<key>teamID</key>\n\t<string>{}</string>\n",
            tid
        ),
        None => String::new(),
    };

    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>{method}</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>compileBitcode</key>
	<false/>
	<key>stripSwiftSymbols</key>
	<true/>
{team_block}</dict>
</plist>
"#
    )
}

pub fn start_ios_build(
    app: AppHandle,
    manager: Arc<Mutex<HashMap<String, ActiveBuild>>>,
    req: IosBuildRequest,
    env_status: EnvStatus,
) -> Result<String, String> {
    if !cfg!(target_os = "macos") {
        return Err("原生 iOS 打包（xcodebuild）仅支持在 macOS 上运行".to_string());
    }
    if env_status.xcode_version.is_none() {
        return Err("未检测到本机 Xcode / xcodebuild，请先安装 Xcode 并配置命令行工具".to_string());
    }

    let project_path = PathBuf::from(&req.project_path);
    if !project_path.is_dir() {
        return Err(format!("项目目录不存在: {}", req.project_path));
    }

    let build_id = Uuid::new_v4().to_string();
    let build_start_ms = Utc::now().timestamp_millis();
    let started_instant = Instant::now();
    let cancelled = Arc::new(AtomicBool::new(false));
    let enriched_path = build_enriched_path(&env_status);

    let bg_id = build_id.clone();
    let bg_app = app.clone();
    let bg_manager = manager.clone();

    tauri::async_runtime::spawn(async move {
        let mut final_status = "success".to_string();
        let mut final_code: Option<i32> = Some(0);
        let mut final_err: Option<String> = None;
        let mut artifacts: Vec<BuildArtifact> = vec![];

        let run_ios_pipeline = async {
            if req.action == "pod_install" {
                let pod_bin = env_status
                    .pod_path
                    .clone()
                    .unwrap_or_else(|| "pod".to_string());
                emit_log(&bg_app, &bg_id, "system", format!("$ {} install", pod_bin));
                let mut cmd = Command::new(&pod_bin);
                cmd.arg("install")
                    .current_dir(&project_path)
                    .env("PATH", &enriched_path)
                    .env("LANG", "en_US.UTF-8");
                let code = run_step_streaming(cmd, &bg_app, &bg_manager, &bg_id, &cancelled).await?;
                if code != Some(0) {
                    return Err(format!("pod install 失败（退出码 {:?}）", code));
                }
                return Ok(vec![]);
            }

            let mut container_args: Vec<String> = Vec::new();
            if let Some(ref ws) = req.workspace_path {
                container_args.push("-workspace".to_string());
                container_args.push(ws.clone());
            } else if let Some(ref proj) = req.xcodeproj_path {
                container_args.push("-project".to_string());
                container_args.push(proj.clone());
            } else {
                return Err("未找到 .xcworkspace 或 .xcodeproj 工程文件".to_string());
            }

            let extra = split_shell_args(&req.extra_args);
            let output_base = project_path.join("build").join("android-packer-ios");
            let safe_scheme = req
                .scheme
                .chars()
                .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect::<String>();
            let archive_path = output_base.join(format!("{}.xcarchive", safe_scheme));
            let export_dir = output_base.join(format!("{}-{}", safe_scheme, req.export_method));

            // Optional Clean step
            if req.action == "clean" || req.clean_first {
                let mut args = vec!["clean".to_string()];
                args.extend(container_args.clone());
                args.extend([
                    "-scheme".to_string(),
                    req.scheme.clone(),
                    "-configuration".to_string(),
                    req.configuration.clone(),
                ]);
                emit_log(
                    &bg_app,
                    &bg_id,
                    "system",
                    format!("$ xcodebuild {}", args.join(" ")),
                );
                let mut cmd = Command::new("xcodebuild");
                cmd.args(&args)
                    .current_dir(&project_path)
                    .env("PATH", &enriched_path)
                    .env("LANG", "en_US.UTF-8");
                let code = run_step_streaming(cmd, &bg_app, &bg_manager, &bg_id, &cancelled).await?;
                if cancelled.load(Ordering::SeqCst) {
                    return Ok(vec![]);
                }
                if code != Some(0) {
                    return Err(format!("xcodebuild clean 失败（退出码 {:?}）", code));
                }
                if req.action == "clean" {
                    return Ok(vec![]);
                }
            }

            // Archive step
            fs::create_dir_all(&output_base)
                .map_err(|e| format!("创建 iOS 输出目录失败: {}", e))?;
            if archive_path.exists() {
                let _ = fs::remove_dir_all(&archive_path);
            }

            let mut archive_args = vec!["archive".to_string()];
            archive_args.extend(container_args.clone());
            archive_args.extend([
                "-scheme".to_string(),
                req.scheme.clone(),
                "-configuration".to_string(),
                req.configuration.clone(),
                "-destination".to_string(),
                "generic/platform=iOS".to_string(),
                "-archivePath".to_string(),
                archive_path.to_string_lossy().to_string(),
                "-allowProvisioningUpdates".to_string(),
            ]);
            if let Some(ref tid) = req.team_id {
                let t = tid.trim();
                if !t.is_empty() {
                    archive_args.push(format!("DEVELOPMENT_TEAM={}", t));
                }
            }
            archive_args.extend(extra.clone());

            emit_log(
                &bg_app,
                &bg_id,
                "system",
                format!("$ xcodebuild {}", archive_args.join(" ")),
            );
            let mut cmd = Command::new("xcodebuild");
            cmd.args(&archive_args)
                .current_dir(&project_path)
                .env("PATH", &enriched_path)
                .env("LANG", "en_US.UTF-8");
            let code = run_step_streaming(cmd, &bg_app, &bg_manager, &bg_id, &cancelled).await?;
            if cancelled.load(Ordering::SeqCst) {
                return Ok(vec![]);
            }
            if code != Some(0) {
                return Err(format!("xcodebuild archive 失败（退出码 {:?}）", code));
            }

            if req.action == "archive" {
                let found = scan_generic_artifacts(&[(output_base, 2)], &[], build_start_ms, true);
                return Ok(found);
            }

            // Export IPA step
            if export_dir.exists() {
                let _ = fs::remove_dir_all(&export_dir);
            }
            fs::create_dir_all(&export_dir)
                .map_err(|e| format!("创建 IPA 导出目录失败: {}", e))?;

            let plist_path = output_base.join("ExportOptions.plist");
            let plist_content =
                generate_export_options_plist(&req.export_method, req.team_id.as_deref());
            fs::write(&plist_path, plist_content)
                .map_err(|e| format!("写入 ExportOptions.plist 失败: {}", e))?;

            let export_args = vec![
                "-exportArchive".to_string(),
                "-archivePath".to_string(),
                archive_path.to_string_lossy().to_string(),
                "-exportPath".to_string(),
                export_dir.to_string_lossy().to_string(),
                "-exportOptionsPlist".to_string(),
                plist_path.to_string_lossy().to_string(),
                "-allowProvisioningUpdates".to_string(),
            ];

            emit_log(
                &bg_app,
                &bg_id,
                "system",
                format!("$ xcodebuild {}", export_args.join(" ")),
            );
            let mut export_cmd = Command::new("xcodebuild");
            export_cmd
                .args(&export_args)
                .current_dir(&project_path)
                .env("PATH", &enriched_path)
                .env("LANG", "en_US.UTF-8");
            let code =
                run_step_streaming(export_cmd, &bg_app, &bg_manager, &bg_id, &cancelled).await?;
            if cancelled.load(Ordering::SeqCst) {
                return Ok(vec![]);
            }
            if code != Some(0) {
                return Err(format!("xcodebuild -exportArchive 失败（退出码 {:?}）", code));
            }

            let found = scan_generic_artifacts(
                &[(export_dir, 3), (output_base, 2)],
                &["ipa"],
                build_start_ms,
                false,
            );
            Ok(found)
        };

        match run_ios_pipeline.await {
            Ok(found) => {
                if cancelled.load(Ordering::SeqCst) {
                    final_status = "cancelled".to_string();
                    final_code = None;
                    emit_log(&bg_app, &bg_id, "system", "iOS 构建已被用户手动中断。".to_string());
                } else {
                    artifacts = found;
                    emit_log(
                        &bg_app,
                        &bg_id,
                        "system",
                        if artifacts.is_empty() {
                            "iOS 任务执行成功！".to_string()
                        } else {
                            format!("iOS 打包完成！已定位 {} 个产物，可在下方一键打开 Finder。", artifacts.len())
                        },
                    );
                }
            }
            Err(e) => {
                if cancelled.load(Ordering::SeqCst) {
                    final_status = "cancelled".to_string();
                    final_code = None;
                    emit_log(&bg_app, &bg_id, "system", "iOS 构建已被用户手动中断。".to_string());
                } else {
                    final_status = "failed".to_string();
                    final_code = Some(1);
                    final_err = Some(e.clone());
                    emit_log(&bg_app, &bg_id, "system", e);
                }
            }
        }

        if let Ok(mut guard) = bg_manager.lock() {
            guard.remove(&bg_id);
        }

        let _ = bg_app.emit(
            "build:finished",
            BuildFinishedEvent {
                build_id: bg_id,
                status: final_status,
                exit_code: final_code,
                duration_ms: started_instant.elapsed().as_millis() as u64,
                artifacts,
                error_message: final_err,
            },
        );
    });

    Ok(build_id)
}

pub fn start_flutter_build(
    app: AppHandle,
    manager: Arc<Mutex<HashMap<String, ActiveBuild>>>,
    req: FlutterBuildRequest,
    env_status: EnvStatus,
) -> Result<String, String> {
    let project_path = PathBuf::from(&req.project_path);
    if !project_path.is_dir() {
        return Err(format!("项目目录不存在: {}", req.project_path));
    }

    if req.action == "ipa" && !cfg!(target_os = "macos") {
        return Err("Flutter 打包 iOS (.ipa) 仅支持在 macOS 上运行".to_string());
    }

    if req.action == "pod_install" && !cfg!(target_os = "macos") {
        return Err("pod install 仅支持在 macOS 上运行".to_string());
    }

    let flutter_bin = env_status.flutter_path.clone().ok_or_else(|| {
        "未检测到 Flutter SDK，请在左下角「环境配置」中指定 Flutter SDK 路径".to_string()
    })?;

    let build_id = Uuid::new_v4().to_string();
    let build_start_ms = Utc::now().timestamp_millis();
    let started_instant = Instant::now();
    let cancelled = Arc::new(AtomicBool::new(false));
    let enriched_path = build_enriched_path(&env_status);

    let bg_id = build_id.clone();
    let bg_app = app.clone();
    let bg_manager = manager.clone();

    tauri::async_runtime::spawn(async move {
        let mut final_status = "success".to_string();
        let mut final_code: Option<i32> = Some(0);
        let mut final_err: Option<String> = None;
        let mut artifacts: Vec<BuildArtifact> = vec![];

        let make_flutter_cmd = |args: &[String]| -> Command {
            let mut c = if cfg!(windows) {
                let mut cmd = Command::new("cmd");
                cmd.arg("/C").arg(&flutter_bin).args(args);
                cmd
            } else {
                let mut cmd = Command::new(&flutter_bin);
                cmd.args(args);
                cmd
            };
            c.current_dir(&project_path)
                .env("PATH", &enriched_path)
                .env("LANG", "en_US.UTF-8");
            if let Some(ref jh) = env_status.java_home {
                c.env("JAVA_HOME", jh);
            }
            if let Some(ref sdk) = env_status.android_sdk {
                c.env("ANDROID_HOME", sdk);
                c.env("ANDROID_SDK_ROOT", sdk);
            }
            c
        };

        let pipeline = async {
            if req.action == "pod_install" {
                let ios_dir = project_path.join("ios");
                if !ios_dir.is_dir() {
                    return Err("未找到 Flutter 项目的 ios/ 目录".to_string());
                }
                let pod_bin = env_status
                    .pod_path
                    .clone()
                    .unwrap_or_else(|| "pod".to_string());
                emit_log(&bg_app, &bg_id, "system", format!("$ cd ios && {} install", pod_bin));
                let mut cmd = Command::new(&pod_bin);
                cmd.arg("install")
                    .current_dir(&ios_dir)
                    .env("PATH", &enriched_path)
                    .env("LANG", "en_US.UTF-8");
                let code = run_step_streaming(cmd, &bg_app, &bg_manager, &bg_id, &cancelled).await?;
                if code != Some(0) {
                    return Err(format!("pod install 失败（退出码 {:?}）", code));
                }
                return Ok(vec![]);
            }

            let is_build_action = matches!(
                req.action.as_str(),
                "apk_release" | "apk_debug" | "aab_release" | "ipa"
            );

            // Optional Clean step before build
            if req.clean_first && is_build_action {
                let clean_args = vec!["clean".to_string()];
                emit_log(&bg_app, &bg_id, "system", "$ flutter clean".to_string());
                let code = run_step_streaming(
                    make_flutter_cmd(&clean_args),
                    &bg_app,
                    &bg_manager,
                    &bg_id,
                    &cancelled,
                )
                .await?;
                if cancelled.load(Ordering::SeqCst) {
                    return Ok(vec![]);
                }
                if code != Some(0) {
                    return Err(format!("flutter clean 失败（退出码 {:?}）", code));
                }
            }

            let mut args: Vec<String> = match req.action.as_str() {
                "clean" => vec!["clean".to_string()],
                "pub_get" => vec!["pub".to_string(), "get".to_string()],
                "apk_release" => {
                    let mut v = vec!["build".to_string(), "apk".to_string(), "--release".to_string()];
                    if req.split_per_abi {
                        v.push("--split-per-abi".to_string());
                    }
                    v
                }
                "apk_debug" => vec!["build".to_string(), "apk".to_string(), "--debug".to_string()],
                "aab_release" => {
                    vec!["build".to_string(), "appbundle".to_string(), "--release".to_string()]
                }
                "ipa" => {
                    let method = match req.export_method.as_deref().unwrap_or("development") {
                        "ad-hoc" => "ad-hoc",
                        "app-store" | "app-store-connect" => "app-store",
                        "enterprise" => "enterprise",
                        _ => "development",
                    };
                    vec![
                        "build".to_string(),
                        "ipa".to_string(),
                        "--export-method".to_string(),
                        method.to_string(),
                    ]
                }
                other => return Err(format!("不支持的 Flutter 操作: {}", other)),
            };

            if is_build_action {
                if let Some(ref fl) = req.flavor {
                    let trimmed = fl.trim();
                    if !trimmed.is_empty() {
                        args.push("--flavor".to_string());
                        args.push(trimmed.to_string());
                    }
                }
            }

            if !req.extra_args.trim().is_empty() {
                args.extend(split_shell_args(&req.extra_args));
            }

            emit_log(
                &bg_app,
                &bg_id,
                "system",
                format!("$ flutter {}", args.join(" ")),
            );

            let code = run_step_streaming(
                make_flutter_cmd(&args),
                &bg_app,
                &bg_manager,
                &bg_id,
                &cancelled,
            )
            .await?;
            if cancelled.load(Ordering::SeqCst) {
                return Ok(vec![]);
            }
            if code != Some(0) {
                return Err(format!("flutter {} 失败（退出码 {:?}）", args.join(" "), code));
            }

            let found = match req.action.as_str() {
                "apk_release" | "apk_debug" => scan_generic_artifacts(
                    &[
                        (project_path.join("build/app/outputs/flutter-apk"), 3),
                        (project_path.join("build/app/outputs/apk"), 4),
                    ],
                    &["apk"],
                    build_start_ms,
                    false,
                ),
                "aab_release" => scan_generic_artifacts(
                    &[(project_path.join("build/app/outputs/bundle"), 4)],
                    &["aab"],
                    build_start_ms,
                    false,
                ),
                "ipa" => scan_generic_artifacts(
                    &[
                        (project_path.join("build/ios/ipa"), 3),
                        (project_path.join("build/ios/archive"), 2),
                    ],
                    &["ipa"],
                    build_start_ms,
                    true,
                ),
                _ => vec![],
            };

            Ok(found)
        };

        match pipeline.await {
            Ok(found) => {
                if cancelled.load(Ordering::SeqCst) {
                    final_status = "cancelled".to_string();
                    final_code = None;
                    emit_log(&bg_app, &bg_id, "system", "Flutter 任务已被用户手动中断。".to_string());
                } else {
                    artifacts = found;
                    emit_log(
                        &bg_app,
                        &bg_id,
                        "system",
                        if artifacts.is_empty() {
                            "Flutter 任务执行成功！".to_string()
                        } else {
                            format!(
                                "Flutter 打包完成！已定位 {} 个产物，可在下方一键打开所在目录。",
                                artifacts.len()
                            )
                        },
                    );
                }
            }
            Err(e) => {
                if cancelled.load(Ordering::SeqCst) {
                    final_status = "cancelled".to_string();
                    final_code = None;
                    emit_log(&bg_app, &bg_id, "system", "Flutter 任务已被用户手动中断。".to_string());
                } else {
                    final_status = "failed".to_string();
                    final_code = Some(1);
                    final_err = Some(e.clone());
                    emit_log(&bg_app, &bg_id, "system", e);
                }
            }
        }

        if let Ok(mut guard) = bg_manager.lock() {
            guard.remove(&bg_id);
        }

        let _ = bg_app.emit(
            "build:finished",
            BuildFinishedEvent {
                build_id: bg_id,
                status: final_status,
                exit_code: final_code,
                duration_ms: started_instant.elapsed().as_millis() as u64,
                artifacts,
                error_message: final_err,
            },
        );
    });

    Ok(build_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    #[test]
    fn generates_valid_development_export_options_plist() {
        let plist = generate_export_options_plist("development", Some("8UC7KL47L7"));
        assert!(plist.contains("<string>development</string>"));
        assert!(plist.contains("<string>8UC7KL47L7</string>"));
        assert!(plist.contains("<string>automatic</string>"));
    }

    #[test]
    fn detects_flutter_and_native_ios_projects() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("ap_flutter_test_{}", nonce));
        let ios_dir = dir.join("ios");
        let proj_dir = ios_dir.join("Runner.xcodeproj");
        let schemes_dir = proj_dir.join("xcshareddata/xcschemes");
        fs::create_dir_all(&schemes_dir).unwrap();
        fs::write(
            dir.join("pubspec.yaml"),
            "name: demo_flutter\nversion: 1.2.3+4\ndependencies:\n  flutter:\n    sdk: flutter\n",
        )
        .unwrap();
        fs::write(
            proj_dir.join("project.pbxproj"),
            "DEVELOPMENT_TEAM = 8UC7KL47L7;\nPRODUCT_BUNDLE_IDENTIFIER = com.example.demo;\n",
        )
        .unwrap();
        fs::write(schemes_dir.join("Runner.xcscheme"), "<Scheme/>").unwrap();

        let info = scan_any_project(&dir).expect("should detect Flutter project");
        assert_eq!(info.project_kind, "flutter");
        let fl = info.flutter.expect("flutter meta");
        assert_eq!(fl.package_name, "demo_flutter");
        assert_eq!(fl.version.as_deref(), Some("1.2.3+4"));
        let ios = fl.ios_meta.expect("ios meta");
        assert_eq!(ios.detected_team_id.as_deref(), Some("8UC7KL47L7"));
        assert!(ios.schemes.contains(&"Runner".to_string()));

        let _ = fs::remove_dir_all(&dir);
    }
}
