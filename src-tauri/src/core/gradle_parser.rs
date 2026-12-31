use crate::core::env_detector::read_local_properties_sdk;
use crate::core::keystore_gen::decode_process_bytes;
use crate::models::{
    AndroidModule, EnvStatus, FlavorInfo, GradleTaskGroup, GradleTaskItem, ProjectInfo,
    ProjectSigningConfig,
};
use regex::Regex;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn strip_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;

    while i < len {
        let c = chars[i];
        let next = chars.get(i + 1).copied();

        if in_single {
            out.push(c);
            if c == '\\' && next.is_some() {
                out.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if c == '\'' {
                in_single = false;
            }
            i += 1;
            continue;
        }

        if in_double {
            out.push(c);
            if c == '\\' && next.is_some() {
                out.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if c == '"' {
                in_double = false;
            }
            i += 1;
            continue;
        }

        if c == '/' && next == Some('/') {
            i += 2;
            while i < len && chars[i] != '\n' {
                i += 1;
            }
            continue;
        }

        if c == '/' && next == Some('*') {
            i += 2;
            while i + 1 < len && !(chars[i] == '*' && chars[i + 1] == '/') {
                if chars[i] == '\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(len);
            continue;
        }

        if c == '\'' {
            in_single = true;
        } else if c == '"' {
            in_double = true;
        }

        out.push(c);
        i += 1;
    }

    out
}

fn extract_block<'a>(source: &'a str, block_name: &str) -> Option<&'a str> {
    let pattern = format!(r"\b{}\s*\{{", regex::escape(block_name));
    let re = Regex::new(&pattern).ok()?;
    let m = re.find(source)?;
    let start = m.end(); // right after '{'

    let bytes = source.as_bytes();
    let mut depth = 1i32;
    let mut idx = start;
    let mut in_single = false;
    let mut in_double = false;

    while idx < bytes.len() {
        let b = bytes[idx];
        if in_single {
            if b == b'\\' {
                idx += 2;
                continue;
            }
            if b == b'\'' {
                in_single = false;
            }
        } else if in_double {
            if b == b'\\' {
                idx += 2;
                continue;
            }
            if b == b'"' {
                in_double = false;
            }
        } else {
            match b {
                b'\'' => in_single = true,
                b'"' => in_double = true,
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(&source[start..idx]);
                    }
                }
                _ => {}
            }
        }
        idx += 1;
    }

    None
}

fn extract_top_level_named_blocks(block_body: &str) -> Vec<(String, String)> {
    let mut results = Vec::new();
    let bytes = block_body.as_bytes();
    let len = bytes.len();
    let mut idx = 0;

    let dsl_re = Regex::new(
        r#"(?:(?:getByName|named|create|register|maybeCreate)\s*\(\s*["']([A-Za-z0-9_-]+)["']\s*\)|([A-Za-z_][A-Za-z0-9_-]*))$"#,
    )
    .unwrap();

    let ignored_keywords: HashSet<&str> = [
        "if",
        "else",
        "for",
        "while",
        "when",
        "try",
        "catch",
        "all",
        "configureEach",
        "signingConfig",
        "ndk",
        "manifestPlaceholders",
        "proguardFiles",
        "matchingFallbacks",
        "buildConfigField",
        "resValue",
        "dimension",
        "initWith",
    ]
    .into_iter()
    .collect();

    let mut header_start = 0;
    let mut in_single = false;
    let mut in_double = false;

    while idx < len {
        let b = bytes[idx];
        if in_single {
            if b == b'\\' {
                idx += 2;
                continue;
            }
            if b == b'\'' {
                in_single = false;
            }
            idx += 1;
            continue;
        }
        if in_double {
            if b == b'\\' {
                idx += 2;
                continue;
            }
            if b == b'"' {
                in_double = false;
            }
            idx += 1;
            continue;
        }

        if b == b'\'' {
            in_single = true;
            idx += 1;
            continue;
        }
        if b == b'"' {
            in_double = true;
            idx += 1;
            continue;
        }

        if b == b'{' {
            let header = block_body[header_start..idx].trim();
            let body_start = idx + 1;
            let mut depth = 1i32;
            let mut cursor = body_start;
            let mut s_q = false;
            let mut d_q = false;

            while cursor < len && depth > 0 {
                let cb = bytes[cursor];
                if s_q {
                    if cb == b'\\' {
                        cursor += 2;
                        continue;
                    }
                    if cb == b'\'' {
                        s_q = false;
                    }
                } else if d_q {
                    if cb == b'\\' {
                        cursor += 2;
                        continue;
                    }
                    if cb == b'"' {
                        d_q = false;
                    }
                } else {
                    match cb {
                        b'\'' => s_q = true,
                        b'"' => d_q = true,
                        b'{' => depth += 1,
                        b'}' => depth -= 1,
                        _ => {}
                    }
                }
                cursor += 1;
            }

            let body_end = if depth == 0 { cursor - 1 } else { len };
            let body = block_body[body_start..body_end].to_string();

            let last_line = header
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("")
                .trim()
                .trim_end_matches('.')
                .trim();

            if let Some(caps) = dsl_re.captures(last_line) {
                let name = caps
                    .get(1)
                    .or_else(|| caps.get(2))
                    .map(|m| m.as_str().to_string());
                if let Some(n) = name {
                    if !ignored_keywords.contains(n.as_str()) {
                        results.push((n, body));
                    }
                }
            }

            idx = cursor;
            header_start = idx;
            continue;
        }

        idx += 1;
    }

    results
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

fn lowercase_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_lowercase().collect::<String>() + chars.as_str(),
    }
}

fn extract_flavor_dimensions(source: &str) -> Vec<String> {
    let mut dims = Vec::new();
    let re = Regex::new(r"flavorDimensions\s*(?:\+?=|\()\s*([^\n]+)|flavorDimensions\s+([^\n]+)")
        .unwrap();
    let quote_re = Regex::new(r#"["']([^"']+)["']"#).unwrap();

    for caps in re.captures_iter(source) {
        let segment = caps
            .get(1)
            .or_else(|| caps.get(2))
            .map(|m| m.as_str())
            .unwrap_or("");
        for q in quote_re.captures_iter(segment) {
            let dim = q[1].trim().to_string();
            if !dim.is_empty() && !dims.contains(&dim) {
                dims.push(dim);
            }
        }
    }

    dims
}

fn extract_flavor_dimension_attr(body: &str) -> Option<String> {
    let re = Regex::new(r#"dimension\s*(?:=|\s)\s*["']([^"']+)["']"#).ok()?;
    re.captures(body)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
}

fn compute_variants(
    build_types: &[String],
    flavor_dimensions: &[String],
    flavors: &[FlavorInfo],
) -> Vec<String> {
    if flavors.is_empty() {
        return build_types.to_vec();
    }

    let mut ordered_dims: Vec<String> = flavor_dimensions.to_vec();
    for f in flavors {
        if !ordered_dims.contains(&f.dimension) {
            ordered_dims.push(f.dimension.clone());
        }
    }

    let mut groups: Vec<Vec<String>> = Vec::new();
    for dim in &ordered_dims {
        let names: Vec<String> = flavors
            .iter()
            .filter(|f| &f.dimension == dim)
            .map(|f| f.name.clone())
            .collect();
        if !names.is_empty() {
            groups.push(names);
        }
    }

    if groups.is_empty() {
        return build_types.to_vec();
    }

    let mut flavor_combos: Vec<String> = vec![String::new()];
    for group in groups {
        let mut next_combos = Vec::new();
        for prefix in &flavor_combos {
            for item in &group {
                if prefix.is_empty() {
                    next_combos.push(item.clone());
                } else {
                    next_combos.push(format!("{}{}", prefix, capitalize_first(item)));
                }
            }
        }
        flavor_combos = next_combos;
    }

    let mut variants = Vec::new();
    for fc in flavor_combos {
        for bt in build_types {
            variants.push(format!("{}{}", fc, capitalize_first(bt)));
        }
    }

    variants
}

fn parse_android_module(
    project_root: &Path,
    module_name: &str,
    relative_path: &str,
) -> Option<AndroidModule> {
    let mod_dir = if relative_path.is_empty() || relative_path == "." {
        project_root.to_path_buf()
    } else {
        project_root.join(relative_path)
    };

    let build_file = [
        mod_dir.join("build.gradle.kts"),
        mod_dir.join("build.gradle"),
    ]
    .into_iter()
    .find(|p| p.is_file())?;

    let raw = fs::read_to_string(&build_file).ok()?;
    let clean = strip_comments(&raw);

    let is_app = clean.contains("com.android.application")
        || clean.contains("android.application")
        || clean.contains("android-application")
        || clean.contains("applicationId");

    if !is_app {
        return None;
    }

    let mut build_types: Vec<String> = vec!["debug".to_string(), "release".to_string()];
    if let Some(bt_block) = extract_block(&clean, "buildTypes") {
        for (name, _) in extract_top_level_named_blocks(bt_block) {
            if !build_types.contains(&name) {
                build_types.push(name);
            }
        }
    }

    let flavor_dimensions = extract_flavor_dimensions(&clean);
    let default_dim = flavor_dimensions
        .first()
        .cloned()
        .unwrap_or_else(|| "default".to_string());

    let mut flavors = Vec::new();
    if let Some(pf_block) = extract_block(&clean, "productFlavors") {
        for (name, body) in extract_top_level_named_blocks(pf_block) {
            let dim = extract_flavor_dimension_attr(&body).unwrap_or_else(|| default_dim.clone());
            if !flavors.iter().any(|f: &FlavorInfo| f.name == name) {
                flavors.push(FlavorInfo {
                    name,
                    dimension: dim,
                });
            }
        }
    }

    let variants = compute_variants(&build_types, &flavor_dimensions, &flavors);

    Some(AndroidModule {
        name: module_name.to_string(),
        relative_path: relative_path.to_string(),
        build_types,
        flavor_dimensions,
        flavors,
        variants,
        source: "static".to_string(),
    })
}

fn parse_settings_modules(project_root: &Path) -> Vec<(String, String)> {
    let settings_file = [
        project_root.join("settings.gradle.kts"),
        project_root.join("settings.gradle"),
    ]
    .into_iter()
    .find(|p| p.is_file());

    let mut modules: Vec<String> = Vec::new();
    let mut custom_dirs: HashMap<String, String> = HashMap::new();

    if let Some(path) = settings_file {
        if let Ok(raw) = fs::read_to_string(&path) {
            let clean = strip_comments(&raw);

            // Match include(...) or include ':a', ':b'
            let include_paren_re = Regex::new(r"(?s)\binclude\s*\(([^)]+)\)").unwrap();
            let include_line_re = Regex::new(r"(?m)^\s*include\s+([^\n(]+)$").unwrap();
            let quote_re = Regex::new(r#"["']([^"']+)["']"#).unwrap();

            for caps in include_paren_re.captures_iter(&clean) {
                for q in quote_re.captures_iter(&caps[1]) {
                    let m = normalize_module_name(&q[1]);
                    if !modules.contains(&m) {
                        modules.push(m);
                    }
                }
            }

            for caps in include_line_re.captures_iter(&clean) {
                for q in quote_re.captures_iter(&caps[1]) {
                    let m = normalize_module_name(&q[1]);
                    if !modules.contains(&m) {
                        modules.push(m);
                    }
                }
            }

            // Match project(":foo").projectDir = file("bar/baz") or File(...)
            let dir_re = Regex::new(
                r#"project\s*\(\s*["']([^"']+)["']\s*\)\.projectDir\s*=\s*(?:file|File)\s*\(\s*["']([^"']+)["']\s*\)"#,
            )
            .unwrap();
            for caps in dir_re.captures_iter(&clean) {
                let name = normalize_module_name(&caps[1]);
                custom_dirs.insert(name, caps[2].to_string());
            }
        }
    }

    if modules.is_empty() && project_root.join("app").is_dir() {
        modules.push(":app".to_string());
    }

    modules
        .into_iter()
        .map(|name| {
            let rel = custom_dirs.get(&name).cloned().unwrap_or_else(|| {
                name.trim_start_matches(':')
                    .replace(':', &std::path::MAIN_SEPARATOR.to_string())
            });
            (name, rel)
        })
        .collect()
}

fn normalize_module_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with(':') {
        trimmed.to_string()
    } else {
        format!(":{}", trimmed)
    }
}

fn read_gradle_wrapper_version(project_root: &Path) -> Option<String> {
    let props_path = project_root.join("gradle/wrapper/gradle-wrapper.properties");
    let content = fs::read_to_string(props_path).ok()?;
    let re = Regex::new(r"gradle-([0-9][0-9a-zA-Z._-]*)-(?:all|bin)\.zip").ok()?;
    re.captures(&content)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

pub fn scan_project(project_path: &Path) -> Result<ProjectInfo, String> {
    if !project_path.is_dir() {
        return Err(format!("项目目录不存在: {}", project_path.display()));
    }

    let has_gradlew = if cfg!(windows) {
        project_path.join("gradlew.bat").is_file() || project_path.join("gradlew").is_file()
    } else {
        project_path.join("gradlew").is_file()
    };

    let has_settings = project_path.join("settings.gradle").is_file()
        || project_path.join("settings.gradle.kts").is_file();
    let has_root_build = project_path.join("build.gradle").is_file()
        || project_path.join("build.gradle.kts").is_file();

    if !has_gradlew && !has_settings && !has_root_build {
        return Err(
            "所选目录看起来不是标准的 Android Gradle 项目（缺少 gradlew / settings.gradle / build.gradle）"
                .to_string(),
        );
    }

    let name = project_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Android Project")
        .to_string();

    let gradle_wrapper_version = read_gradle_wrapper_version(project_path);
    let local_sdk_dir = read_local_properties_sdk(project_path);

    let candidates = parse_settings_modules(project_root_ref(project_path));
    let mut modules = Vec::new();
    for (mod_name, rel_path) in candidates {
        if let Some(module) = parse_android_module(project_path, &mod_name, &rel_path) {
            modules.push(module);
        }
    }

    // Fallback: check root build.gradle in single-module projects
    if modules.is_empty() {
        if let Some(root_mod) = parse_android_module(project_path, ":", ".") {
            modules.push(root_mod);
        }
    }

    // Always provide a sensible fallback module if project has settings/gradlew
    if modules.is_empty() {
        modules.push(AndroidModule {
            name: ":app".to_string(),
            relative_path: "app".to_string(),
            build_types: vec!["debug".to_string(), "release".to_string()],
            flavor_dimensions: vec![],
            flavors: vec![],
            variants: vec!["debug".to_string(), "release".to_string()],
            source: "fallback".to_string(),
        });
    }

    Ok(ProjectInfo {
        name,
        path: project_path.to_string_lossy().to_string(),
        project_kind: "android".to_string(),
        has_gradlew,
        gradle_wrapper_version,
        local_sdk_dir,
        modules,
        ios: None,
        flutter: None,
    })
}

fn project_root_ref(p: &Path) -> &Path {
    p
}

pub fn ensure_gradlew_executable(project_path: &Path) -> Result<PathBuf, String> {
    if cfg!(windows) {
        let bat = project_path.join("gradlew.bat");
        if bat.is_file() {
            Ok(bat)
        } else {
            Err(format!("项目根目录缺少 gradlew.bat: {}", bat.display()))
        }
    } else {
        let sh = project_path.join("gradlew");
        if !sh.is_file() {
            return Err(format!("项目根目录缺少 gradlew: {}", sh.display()));
        }
        #[cfg(unix)]
        {
            if let Ok(meta) = fs::metadata(&sh) {
                let mode = meta.permissions().mode();
                if (mode & 0o111) == 0 {
                    let mut perms = meta.permissions();
                    perms.set_mode(mode | 0o755);
                    let _ = fs::set_permissions(&sh, perms);
                }
            }
        }
        Ok(sh)
    }
}

pub fn refresh_variants_via_gradle(
    project_path: &Path,
    module_name: &str,
    env_status: &EnvStatus,
) -> Result<Vec<String>, String> {
    let gradlew = ensure_gradlew_executable(project_path)?;
    let task = if module_name == ":" || module_name.is_empty() {
        "tasks".to_string()
    } else {
        format!("{}:tasks", module_name)
    };

    let mut cmd = if cfg!(windows) {
        let gradlew_str = gradlew.to_string_lossy().into_owned();
        let mut c = Command::new("cmd");
        c.args(["/C", &gradlew_str, &task, "--group=build", "--console=plain"]);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new(&gradlew);
        c.args([&task, "--group=build", "--console=plain"]);
        c
    };

    cmd.current_dir(project_path);
    apply_env_to_std_cmd(&mut cmd, env_status);

    let output = cmd
        .output()
        .map_err(|e| format!("执行 gradlew tasks 失败: {}", e))?;

    let stdout = decode_process_bytes(&output.stdout);
    let stderr = decode_process_bytes(&output.stderr);

    if !output.status.success() {
        return Err(format!(
            "Gradle 同步变体失败：\n{}",
            if !stderr.trim().is_empty() {
                stderr.trim()
            } else {
                stdout.trim()
            }
        ));
    }

    let re = Regex::new(r"(?m)^(?:assemble|bundle)([A-Z][A-Za-z0-9]*)\s+-").unwrap();
    let mut set = BTreeSet::new();

    for caps in re.captures_iter(&stdout) {
        let raw = &caps[1];
        if raw.ends_with("AndroidTest")
            || raw.ends_with("UnitTest")
            || raw == "Test"
            || raw.ends_with("Test")
        {
            continue;
        }
        set.insert(lowercase_first(raw));
    }

    if set.is_empty() {
        return Err("未能从 Gradle tasks 输出中识别出 assemble/bundle 变体任务".to_string());
    }

    Ok(set.into_iter().collect())
}

pub fn parse_gradle_tasks_output(stdout: &str, module_name: &str) -> Vec<GradleTaskGroup> {
    let lines: Vec<&str> = stdout.lines().collect();
    let module_prefix = if module_name.trim().is_empty() || module_name.trim() == ":" {
        String::new()
    } else {
        format!("{}:", module_name.trim())
    };
    let bare_mod_prefix = module_name.trim().trim_start_matches(':');

    let dash_re = Regex::new(r"^-{3,}$").unwrap();
    let task_re = Regex::new(r"^([A-Za-z0-9:_-]+)(?:\s+-\s+(.*))?$").unwrap();

    let mut groups_map: std::collections::BTreeMap<String, Vec<GradleTaskItem>> =
        std::collections::BTreeMap::new();
    let mut current_group: Option<String> = None;
    let mut i = 0;

    while i < lines.len() {
        let trimmed = lines[i].trim();

        // Detect section header: "<Group Name> tasks" followed by "-----"
        if i + 1 < lines.len() && dash_re.is_match(lines[i + 1].trim()) {
            let lower = trimmed.to_ascii_lowercase();
            if let Some(prefix) = lower.strip_suffix(" tasks") {
                let gname = prefix.trim().to_string();
                if !gname.is_empty() && !gname.contains("all tasks runnable") {
                    current_group = Some(gname);
                    i += 2;
                    continue;
                }
            }
            // Non-task dashed header (like "Tasks runnable from project ':app'")
            current_group = None;
            i += 2;
            continue;
        }

        if trimmed.is_empty() {
            current_group = None;
            i += 1;
            continue;
        }

        if let Some(ref gname) = current_group {
            if trimmed.starts_with('>')
                || trimmed.starts_with("BUILD ")
                || trimmed.starts_with("To see ")
                || trimmed.starts_with("Deprecated ")
                || trimmed.starts_with("Note:")
            {
                i += 1;
                continue;
            }

            if let Some(caps) = task_re.captures(trimmed) {
                let raw_name = caps[1].trim();
                // Normalize sub-project prefix if present (e.g. "app:assembleDebug" -> "assembleDebug")
                let display_name = if !bare_mod_prefix.is_empty() {
                    raw_name
                        .strip_prefix(&format!(":{}:", bare_mod_prefix))
                        .or_else(|| raw_name.strip_prefix(&format!("{}:", bare_mod_prefix)))
                        .unwrap_or(raw_name)
                } else {
                    raw_name
                }
                .to_string();

                let full_task = if raw_name.starts_with(':') {
                    raw_name.to_string()
                } else if raw_name.contains(':') {
                    format!(":{}", raw_name)
                } else {
                    format!("{}{}", module_prefix, display_name)
                };

                let description = caps
                    .get(2)
                    .map(|m| m.as_str().trim().to_string())
                    .filter(|s| !s.is_empty());

                let list = groups_map.entry(gname.clone()).or_default();
                if !list.iter().any(|t| t.full_task == full_task) {
                    list.push(GradleTaskItem {
                        name: display_name,
                        full_task,
                        description,
                    });
                }
            }
        }

        i += 1;
    }

    groups_map
        .into_iter()
        .filter(|(_, tasks)| !tasks.is_empty())
        .map(|(name, mut tasks)| {
            tasks.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
            GradleTaskGroup { name, tasks }
        })
        .collect()
}

const LIST_TASKS_INIT_SCRIPT: &str = r#"
allprojects { p ->
    def registerAction = { task ->
        if (task.metaClass.respondsTo(task, "notCompatibleWithConfigurationCache", String)) {
            task.notCompatibleWithConfigurationCache("Android Packer read-only task introspection")
        }
        task.doLast {
            def names = new ArrayList(p.tasks.names)
            Collections.sort(names)
            for (String n : names) {
                if (n == "androidPackerListTasks") continue
                String grp = "other"
                String desc = ""
                try {
                    def t = p.tasks.named(n).get()
                    if (t.group != null && !t.group.trim().isEmpty()) {
                        grp = t.group.trim().toLowerCase()
                    }
                    if (t.description != null) {
                        desc = t.description.replace("\r", " ").replace("\n", " ").trim()
                    }
                } catch (Throwable ignored) {
                    continue
                }
                println("AP_TASK\t" + grp + "\t" + n + "\t" + desc)
            }
        }
    }
    if (p.tasks.metaClass.respondsTo(p.tasks, "register", String, Closure)) {
        p.tasks.register("androidPackerListTasks", registerAction)
    } else {
        p.tasks.create("androidPackerListTasks", registerAction)
    }
}
"#;

pub fn parse_init_script_tasks_output(stdout: &str, module_name: &str) -> Vec<GradleTaskGroup> {
    let module_prefix = if module_name.trim().is_empty() || module_name.trim() == ":" {
        String::new()
    } else {
        format!("{}:", module_name.trim())
    };

    let mut groups_map: std::collections::BTreeMap<String, Vec<GradleTaskItem>> =
        std::collections::BTreeMap::new();

    for line in stdout.lines() {
        let Some(rest) = line.strip_prefix("AP_TASK\t") else {
            continue;
        };
        let mut parts = rest.splitn(3, '\t');
        let group_name = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("other")
            .to_ascii_lowercase();
        let Some(task_name) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        let description = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let full_task = format!("{}{}", module_prefix, task_name);
        let list = groups_map.entry(group_name).or_default();
        if !list.iter().any(|t| t.full_task == full_task) {
            list.push(GradleTaskItem {
                name: task_name.to_string(),
                full_task,
                description,
            });
        }
    }

    groups_map
        .into_iter()
        .filter(|(_, tasks)| !tasks.is_empty())
        .map(|(name, mut tasks)| {
            tasks.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
            GradleTaskGroup { name, tasks }
        })
        .collect()
}

fn run_gradle_init_script_tasks(
    project_path: &Path,
    gradlew: &Path,
    module_name: &str,
    env_status: &EnvStatus,
) -> Result<Vec<GradleTaskGroup>, String> {
    let script_path = std::env::temp_dir().join(format!(
        "android_packer_tasks_{}.gradle",
        std::process::id()
    ));
    fs::write(&script_path, LIST_TASKS_INIT_SCRIPT)
        .map_err(|e| format!("写入临时 Gradle 探测脚本失败: {}", e))?;

    let task = if module_name.trim().is_empty() || module_name.trim() == ":" {
        "androidPackerListTasks".to_string()
    } else {
        format!("{}:androidPackerListTasks", module_name.trim())
    };
    let script_str = script_path.to_string_lossy().into_owned();

    let mut cmd = if cfg!(windows) {
        let gradlew_str = gradlew.to_string_lossy().into_owned();
        let mut c = Command::new("cmd");
        c.args([
            "/C",
            &gradlew_str,
            "--init-script",
            &script_str,
            &task,
            "--console=plain",
            "-q",
        ]);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new(gradlew);
        c.args([
            "--init-script",
            &script_str,
            &task,
            "--console=plain",
            "-q",
        ]);
        c
    };

    cmd.current_dir(project_path);
    apply_env_to_std_cmd(&mut cmd, env_status);

    let output = cmd.output();
    let _ = fs::remove_file(&script_path);

    let output = output.map_err(|e| format!("执行 Gradle 任务探测失败: {}", e))?;
    let stdout = decode_process_bytes(&output.stdout);
    let stderr = decode_process_bytes(&output.stderr);

    if !output.status.success() {
        return Err(if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        });
    }

    let groups = parse_init_script_tasks_output(&stdout, module_name);
    if groups.is_empty() {
        return Err("容错任务探测未返回任务条目".to_string());
    }
    Ok(groups)
}

pub fn fetch_all_gradle_tasks(
    project_path: &Path,
    module_name: &str,
    env_status: &EnvStatus,
) -> Result<Vec<GradleTaskGroup>, String> {
    let gradlew = ensure_gradlew_executable(project_path)?;

    // 1. Primary: fault-tolerant read-only init-script (skips broken lazy tasks such as Compose Preview)
    if let Ok(groups) = run_gradle_init_script_tasks(project_path, &gradlew, module_name, env_status)
    {
        return Ok(groups);
    }

    // 2. Fallback: standard `gradlew :<module>:tasks --all`
    let task = if module_name.trim().is_empty() || module_name.trim() == ":" {
        "tasks".to_string()
    } else {
        format!("{}:tasks", module_name.trim())
    };

    let mut cmd = if cfg!(windows) {
        let gradlew_str = gradlew.to_string_lossy().into_owned();
        let mut c = Command::new("cmd");
        c.args(["/C", &gradlew_str, &task, "--all", "--console=plain"]);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new(&gradlew);
        c.args([&task, "--all", "--console=plain"]);
        c
    };

    cmd.current_dir(project_path);
    apply_env_to_std_cmd(&mut cmd, env_status);

    let output = cmd
        .output()
        .map_err(|e| format!("执行 gradlew tasks --all 失败: {}", e))?;

    let stdout = decode_process_bytes(&output.stdout);
    let stderr = decode_process_bytes(&output.stderr);

    if !output.status.success() {
        return Err(format!(
            "获取 Gradle 任务列表失败：\n{}",
            if !stderr.trim().is_empty() {
                stderr.trim()
            } else {
                stdout.trim()
            }
        ));
    }

    let groups = parse_gradle_tasks_output(&stdout, module_name);
    if groups.is_empty() {
        return Err("未从 gradlew tasks --all 输出中解析到任何任务".to_string());
    }

    Ok(groups)
}

pub fn apply_env_to_std_cmd(cmd: &mut Command, env_status: &EnvStatus) {
    if let Some(ref java_home) = env_status.java_home {
        cmd.env("JAVA_HOME", java_home);
        let java_bin = Path::new(java_home).join("bin");
        let sep = if cfg!(windows) { ";" } else { ":" };
        let current_path = std::env::var("PATH").unwrap_or_default();
        cmd.env(
            "PATH",
            format!("{}{}{}", java_bin.to_string_lossy(), sep, current_path),
        );
    }

    if let Some(ref sdk) = env_status.android_sdk {
        cmd.env("ANDROID_HOME", sdk);
        cmd.env("ANDROID_SDK_ROOT", sdk);
    }

    let existing_opts = std::env::var("JAVA_TOOL_OPTIONS").unwrap_or_default();
    if !existing_opts.contains("file.encoding") {
        let next_opts = if existing_opts.trim().is_empty() {
            "-Dfile.encoding=UTF-8".to_string()
        } else {
            format!("{} -Dfile.encoding=UTF-8", existing_opts.trim())
        };
        cmd.env("JAVA_TOOL_OPTIONS", next_opts);
    }
}

fn unescape_prop_value(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(next) = chars.next() {
                out.push(next);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn load_properties_file(path: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(content) = fs::read_to_string(path) else {
        return map;
    };
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with('!') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=').or_else(|| trimmed.split_once(':')) {
            let key = k.trim().to_string();
            let val = unescape_prop_value(v.trim());
            if !key.is_empty() && !val.is_empty() {
                map.insert(key, val);
            }
        }
    }
    map
}

fn normalize_path(path: PathBuf) -> String {
    let mut normalized = PathBuf::new();
    for comp in path.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized.to_string_lossy().to_string()
}

fn resolve_keystore_path(
    raw: &str,
    project_root: &Path,
    module_dir: &Path,
    prefer_root: bool,
) -> String {
    let cleaned = raw.trim().trim_matches('"').trim_matches('\'');
    let p = Path::new(cleaned);
    if p.is_absolute() {
        return normalize_path(p.to_path_buf());
    }

    let first_base = if prefer_root { project_root } else { module_dir };
    let second_base = if prefer_root { module_dir } else { project_root };

    let first_candidate = first_base.join(p);
    if first_candidate.is_file() {
        return normalize_path(first_candidate);
    }

    let second_candidate = second_base.join(p);
    if second_candidate.is_file() {
        return normalize_path(second_candidate);
    }

    normalize_path(first_candidate)
}

fn extract_signing_field(
    body: &str,
    field_name: &str,
    props: &HashMap<String, String>,
) -> Option<(String, bool)> {
    // Match lines starting with field_name = ... or field_name ...
    let line_re = Regex::new(&format!(
        r"(?m)^\s*{}\s*(?:=|\s)\s*(.+?)\s*;?\s*$",
        regex::escape(field_name)
    ))
    .ok()?;
    let caps = line_re.captures(body)?;
    let expr = caps[1].trim();
    let prefer_root = expr.contains("rootProject") || expr.contains("rootDir");

    // 1. Property lookup: getProperty("KEY"), ["KEY"], findProperty("KEY"), property("KEY")
    let prop_lookup_re = Regex::new(
        r#"(?:getProperty|findProperty|property)\s*\(\s*["']([^"']+)["']\s*\)|\[\s*["']([^"']+)["']\s*\]"#,
    )
    .ok()?;
    if let Some(p_caps) = prop_lookup_re.captures(expr) {
        let key = p_caps
            .get(1)
            .or_else(|| p_caps.get(2))
            .map(|m| m.as_str())
            .unwrap_or("");
        if let Some(val) = props.get(key) {
            return Some((val.clone(), prefer_root));
        }
    }

    // 2. Direct string literal or file("...") / File(rootDir, "...")
    let file_two_arg_re =
        Regex::new(r#"(?:file|File)\s*\([^,]+,\s*["']([^"']+)["']\s*\)"#).ok()?;
    if let Some(f_caps) = file_two_arg_re.captures(expr) {
        return Some((f_caps[1].to_string(), prefer_root));
    }

    let quoted_re = Regex::new(r#"["']([^"']+)["']"#).ok()?;
    if let Some(q_caps) = quoted_re.captures(expr) {
        let val = q_caps[1].trim().to_string();
        if !val.is_empty() && !expr.contains("System.getenv") {
            return Some((val, prefer_root));
        }
    }

    // 3. Bare identifier that matches a loaded property key (e.g. storePassword RELEASE_STORE_PASSWORD)
    let ident_re = Regex::new(r"^([A-Za-z_][A-Za-z0-9_.]*)$").ok()?;
    if let Some(i_caps) = ident_re.captures(expr) {
        if let Some(val) = props.get(&i_caps[1]) {
            return Some((val.clone(), prefer_root));
        }
    }

    None
}

fn find_prop_ci(props: &HashMap<String, String>, candidates: &[&str]) -> Option<String> {
    for candidate in candidates {
        if let Some(v) = props.get(*candidate) {
            return Some(v.clone());
        }
    }
    let lower_candidates: Vec<String> = candidates.iter().map(|c| c.to_ascii_lowercase()).collect();
    for (k, v) in props {
        let kl = k.to_ascii_lowercase();
        if lower_candidates.contains(&kl) {
            return Some(v.clone());
        }
    }
    None
}

pub fn extract_project_signing_configs(
    project_root: &Path,
    module_relative_path: &str,
) -> Vec<ProjectSigningConfig> {
    let module_dir = if module_relative_path.is_empty() || module_relative_path == "." {
        project_root.to_path_buf()
    } else {
        project_root.join(module_relative_path)
    };

    // Load properties from common Android signing property files
    let prop_file_names = [
        "gradle.properties",
        "local.properties",
        "sign.properties",
        "signing.properties",
        "key.properties",
        "keystore.properties",
    ];

    let mut merged_props: HashMap<String, String> = HashMap::new();
    let mut dedicated_prop_configs: Vec<ProjectSigningConfig> = Vec::new();

    for base in [project_root, module_dir.as_path()] {
        for fname in prop_file_names {
            let p = base.join(fname);
            if p.is_file() {
                let loaded = load_properties_file(&p);
                let is_dedicated = matches!(
                    fname,
                    "sign.properties"
                        | "signing.properties"
                        | "key.properties"
                        | "keystore.properties"
                );
                if is_dedicated {
                    let sf = find_prop_ci(
                        &loaded,
                        &[
                            "storeFile",
                            "store_file",
                            "keystoreFile",
                            "keystore_file",
                            "keystorePath",
                            "keystore_path",
                            "releaseStoreFile",
                            "RELEASE_STORE_FILE",
                            "jksPath",
                            "store.file",
                        ],
                    )
                    .map(|raw| resolve_keystore_path(&raw, project_root, &module_dir, true));
                    let sp = find_prop_ci(
                        &loaded,
                        &[
                            "storePassword",
                            "store_password",
                            "keystorePassword",
                            "keystore_password",
                            "releaseStorePassword",
                            "RELEASE_STORE_PASSWORD",
                            "store.password",
                        ],
                    );
                    let ka = find_prop_ci(
                        &loaded,
                        &[
                            "keyAlias",
                            "key_alias",
                            "alias",
                            "releaseKeyAlias",
                            "RELEASE_KEY_ALIAS",
                            "key.alias",
                        ],
                    );
                    let kp = find_prop_ci(
                        &loaded,
                        &[
                            "keyPassword",
                            "key_password",
                            "releaseKeyPassword",
                            "RELEASE_KEY_PASSWORD",
                            "key.password",
                        ],
                    );
                    if sf.is_some() || sp.is_some() || ka.is_some() {
                        dedicated_prop_configs.push(ProjectSigningConfig {
                            name: fname.to_string(),
                            source: fname.to_string(),
                            store_file: sf,
                            store_password: sp,
                            key_alias: ka,
                            key_password: kp,
                        });
                    }
                }
                merged_props.extend(loaded);
            }
        }
    }

    let mut configs: Vec<ProjectSigningConfig> = Vec::new();

    let build_file = [
        module_dir.join("build.gradle.kts"),
        module_dir.join("build.gradle"),
    ]
    .into_iter()
    .find(|p| p.is_file());

    if let Some(bf) = build_file {
        if let Ok(raw) = fs::read_to_string(&bf) {
            let clean = strip_comments(&raw);
            let source_name = bf
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("build.gradle")
                .to_string();

            if let Some(sc_block) = extract_block(&clean, "signingConfigs") {
                for (name, body) in extract_top_level_named_blocks(sc_block) {
                    let store_file = extract_signing_field(&body, "storeFile", &merged_props)
                        .map(|(val, prefer_root)| {
                            resolve_keystore_path(&val, project_root, &module_dir, prefer_root)
                        });
                    let store_password =
                        extract_signing_field(&body, "storePassword", &merged_props)
                            .map(|(v, _)| v);
                    let key_alias =
                        extract_signing_field(&body, "keyAlias", &merged_props).map(|(v, _)| v);
                    let key_password = extract_signing_field(&body, "keyPassword", &merged_props)
                        .map(|(v, _)| v);

                    if store_file.is_some()
                        || store_password.is_some()
                        || key_alias.is_some()
                        || key_password.is_some()
                    {
                        configs.push(ProjectSigningConfig {
                            name,
                            source: source_name.clone(),
                            store_file,
                            store_password,
                            key_alias,
                            key_password,
                        });
                    }
                }
            }
        }
    }

    // If no signingConfigs extracted from build.gradle(.kts), or add dedicated prop file if unique
    if configs.is_empty() {
        configs.extend(dedicated_prop_configs);
    }

    // Also check gradle.properties / local.properties fallback if still empty
    if configs.is_empty() && !merged_props.is_empty() {
        let sf = find_prop_ci(
            &merged_props,
            &[
                "RELEASE_STORE_FILE",
                "KEYSTORE_FILE",
                "signing.storeFile",
                "storeFile",
            ],
        )
        .map(|raw| resolve_keystore_path(&raw, project_root, &module_dir, true));
        let sp = find_prop_ci(
            &merged_props,
            &[
                "RELEASE_STORE_PASSWORD",
                "KEYSTORE_PASSWORD",
                "signing.storePassword",
                "storePassword",
            ],
        );
        let ka = find_prop_ci(
            &merged_props,
            &[
                "RELEASE_KEY_ALIAS",
                "KEY_ALIAS",
                "signing.keyAlias",
                "keyAlias",
            ],
        );
        let kp = find_prop_ci(
            &merged_props,
            &[
                "RELEASE_KEY_PASSWORD",
                "KEY_PASSWORD",
                "signing.keyPassword",
                "keyPassword",
            ],
        );
        if sf.is_some() || sp.is_some() || ka.is_some() {
            configs.push(ProjectSigningConfig {
                name: "properties".to_string(),
                source: "properties".to_string(),
                store_file: sf,
                store_password: sp,
                key_alias: ka,
                key_password: kp,
            });
        }
    }

    // Sort: prefer "release", then other non-debug configs, then "debug"
    configs.sort_by_key(|c| {
        let lower = c.name.to_ascii_lowercase();
        if lower == "release" {
            0
        } else if lower.contains("release") {
            1
        } else if lower == "debug" {
            3
        } else {
            2
        }
    });

    configs
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parses_kotlin_dsl_flavors_and_build_types() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("android_packer_test_{}", nonce));
        let app_dir = dir.join("app");
        fs::create_dir_all(&app_dir).unwrap();

        fs::write(dir.join("settings.gradle.kts"), r#"include(":app", ":core")"#).unwrap();
        fs::write(dir.join("gradlew"), "#!/bin/sh\n").unwrap();
        fs::write(
            app_dir.join("build.gradle.kts"),
            r#"
plugins {
    id("com.android.application")
}
android {
    // comment with buildTypes { fake {} }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
        }
        create("staging") {
            initWith(getByName("debug"))
        }
    }
    flavorDimensions += listOf("tier")
    productFlavors {
        create("free") {
            dimension = "tier"
        }
        create("pro") {
            dimension = "tier"
        }
    }
}
"#,
        )
        .unwrap();

        let info = scan_project(&dir).expect("should scan project");
        assert_eq!(info.modules.len(), 1);
        let app = &info.modules[0];
        assert_eq!(app.name, ":app");
        assert_eq!(
            app.variants,
            vec![
                "freeDebug",
                "freeRelease",
                "freeStaging",
                "proDebug",
                "proRelease",
                "proStaging"
            ]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_signing_configs_from_gradle_and_properties() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("android_packer_sign_{}", nonce));
        let app_dir = dir.join("app");
        fs::create_dir_all(&app_dir).unwrap();

        let fake_jks = dir.join("release.jks");
        fs::write(&fake_jks, b"dummy").unwrap();
        fs::write(
            dir.join("keystore.properties"),
            "storeFile=release.jks\nstorePassword=secretPass123\nkeyAlias=prodAlias\nkeyPassword=secretPass123\n",
        )
        .unwrap();
        fs::write(
            app_dir.join("build.gradle.kts"),
            r#"
android {
    signingConfigs {
        create("release") {
            storeFile = rootProject.file(props.getProperty("storeFile"))
            storePassword = props.getProperty("storePassword")
            keyAlias = props["keyAlias"] as String
            keyPassword = props.getProperty("keyPassword")
        }
    }
}
"#,
        )
        .unwrap();

        let configs = extract_project_signing_configs(&dir, "app");
        assert_eq!(configs.len(), 1);
        assert_eq!(configs[0].name, "release");
        assert_eq!(
            configs[0].store_file.as_deref(),
            Some(fake_jks.to_string_lossy().as_ref())
        );
        assert_eq!(configs[0].store_password.as_deref(), Some("secretPass123"));
        assert_eq!(configs[0].key_alias.as_deref(), Some("prodAlias"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_all_gradle_tasks_grouped_output() {
        let sample = r#"
> Task :app:tasks

------------------------------------------------------------
Tasks runnable from project ':app'
------------------------------------------------------------

Build tasks
-----------
assemble - Assemble main outputs for all the variants.
bundle - Assemble bundles for all the variants.
clean - Deletes the build directory.

Firebase crashlytics tasks
--------------------------
uploadCrashlyticsSymbolFileRelease - Uploads symbol file.

Other tasks
-----------
assembleDebug
assembleRelease
bundleRelease
checkDebugAarMetadata

BUILD SUCCESSFUL in 2s
"#;

        let groups = parse_gradle_tasks_output(sample, ":app");
        assert_eq!(groups.len(), 3);
        assert_eq!(groups[0].name, "build");
        assert_eq!(groups[0].tasks.len(), 3);
        assert_eq!(groups[0].tasks[0].full_task, ":app:assemble");
        assert_eq!(groups[1].name, "firebase crashlytics");
        assert_eq!(
            groups[1].tasks[0].name,
            "uploadCrashlyticsSymbolFileRelease"
        );
        assert_eq!(groups[2].name, "other");
        assert_eq!(groups[2].tasks.len(), 4);
        assert_eq!(groups[2].tasks[2].full_task, ":app:bundleRelease");
    }

    #[test]
    fn parses_init_script_task_lines() {
        let sample = "AP_TASK\tbuild\tclean\tDeletes the build directory.\nAP_TASK\tother\tassembleRelease\tAssembles main output\n";
        let groups = parse_init_script_tasks_output(sample, ":app");
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].name, "build");
        assert_eq!(groups[0].tasks[0].full_task, ":app:clean");
        assert_eq!(groups[1].name, "other");
        assert_eq!(groups[1].tasks[0].full_task, ":app:assembleRelease");
    }
}
