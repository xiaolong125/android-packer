use crate::core::artifact_scanner::scan_build_artifacts;
use crate::core::gradle_parser::{apply_env_to_std_cmd, ensure_gradlew_executable};
use crate::core::keystore_gen::decode_process_bytes;
use crate::models::{BuildFinishedEvent, BuildFormat, BuildLogEvent, BuildRequest, EnvStatus};
use chrono::Utc;
use regex::Regex;
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct ActiveBuild {
    pub pid: u32,
    pub cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct BuildManager {
    pub active: Arc<Mutex<HashMap<String, ActiveBuild>>>,
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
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

fn strip_ansi(input: &str) -> String {
    let re = Regex::new(r"\x1b\[[0-9;?]*[a-zA-Z]").unwrap();
    re.replace_all(input, "").into_owned()
}

fn build_gradle_args(req: &BuildRequest) -> Result<Vec<String>, String> {
    let mut args = Vec::new();

    let module_prefix = if req.module.trim().is_empty() || req.module.trim() == ":" {
        String::new()
    } else {
        format!("{}:", req.module.trim())
    };

    if req.clean {
        if module_prefix.is_empty() {
            args.push("clean".to_string());
        } else {
            args.push(format!("{}clean", module_prefix));
        }
    }

    if let Some(ref custom) = req.custom_tasks {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            args.extend(split_shell_args(trimmed));
        }
    }

    if args.is_empty() || (args.len() == 1 && req.clean) {
        let variant = req.variant.trim();
        if variant.is_empty() {
            return Err("请先选择构建 Variant（或输入自定义 Gradle 任务）".to_string());
        }
        let cap = capitalize_first(variant);
        match req.format {
            BuildFormat::Apk => args.push(format!("{}assemble{}", module_prefix, cap)),
            BuildFormat::Aab => args.push(format!("{}bundle{}", module_prefix, cap)),
            BuildFormat::Both => {
                args.push(format!("{}assemble{}", module_prefix, cap));
                args.push(format!("{}bundle{}", module_prefix, cap));
            }
        }
    }

    args.push("--console=plain".to_string());

    if req.no_daemon {
        args.push("--no-daemon".to_string());
    }

    if !req.extra_args.trim().is_empty() {
        args.extend(split_shell_args(&req.extra_args));
    }

    Ok(args)
}

fn apply_env_to_tokio_cmd(cmd: &mut Command, env_status: &EnvStatus) {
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

pub fn start_build(
    app: AppHandle,
    manager: Arc<Mutex<HashMap<String, ActiveBuild>>>,
    req: BuildRequest,
    env_status: EnvStatus,
) -> Result<String, String> {
    let project_path = Path::new(&req.project_path);
    if !project_path.is_dir() {
        return Err(format!("项目目录不存在: {}", req.project_path));
    }

    if env_status.java_home.is_none() {
        return Err("未检测到可用的 JDK，请在左下角「环境配置」中指定 JAVA_HOME".to_string());
    }

    let gradlew_path = ensure_gradlew_executable(project_path)?;
    let gradle_args = build_gradle_args(&req)?;
    let build_id = Uuid::new_v4().to_string();
    let build_start_ms = Utc::now().timestamp_millis();
    let started_instant = Instant::now();

    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&gradlew_path).args(&gradle_args);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new(&gradlew_path);
        c.args(&gradle_args);
        #[cfg(unix)]
        unsafe {
            c.pre_exec(|| {
                libc::setpgid(0, 0);
                Ok(())
            });
        }
        c
    };

    cmd.current_dir(project_path)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(Stdio::null());

    apply_env_to_tokio_cmd(&mut cmd, &env_status);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 Gradle 进程失败: {}", e))?;

    let pid = child
        .id()
        .ok_or_else(|| "无法获取 Gradle 子进程 PID".to_string())?;
    let cancelled = Arc::new(AtomicBool::new(false));

    {
        let mut guard = manager.lock().map_err(|_| "内部状态锁异常".to_string())?;
        guard.insert(
            build_id.clone(),
            ActiveBuild {
                pid,
                cancelled: cancelled.clone(),
            },
        );
    }

    let cmd_preview = format!(
        "{} {}",
        gradlew_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("gradlew"),
        gradle_args.join(" ")
    );
    emit_log(&app, &build_id, "system", format!("$ {}", cmd_preview));
    if let Some(ref jh) = env_status.java_home {
        emit_log(
            &app,
            &build_id,
            "system",
            format!(
                "JAVA_HOME = {} (JDK {})",
                jh,
                env_status.java_version.as_deref().unwrap_or("unknown")
            ),
        );
    }
    if let Some(ref sdk) = env_status.android_sdk {
        emit_log(&app, &build_id, "system", format!("ANDROID_HOME = {}", sdk));
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let bg_build_id = build_id.clone();
    let bg_app = app.clone();
    let bg_manager = manager.clone();
    let bg_project_path = req.project_path.clone();
    let bg_module_rel = req.module_relative_path.clone();
    let bg_gradle_args = gradle_args.clone();

    tauri::async_runtime::spawn(async move {
        let out_handle = stdout.map(|s| {
            let a = bg_app.clone();
            let id = bg_build_id.clone();
            tauri::async_runtime::spawn(async move {
                pump_stream(s, a, id, "stdout").await;
            })
        });

        let err_handle = stderr.map(|s| {
            let a = bg_app.clone();
            let id = bg_build_id.clone();
            tauri::async_runtime::spawn(async move {
                pump_stream(s, a, id, "stderr").await;
            })
        });

        let wait_result = child.wait().await;

        if let Some(h) = out_handle {
            let _ = h.await;
        }
        if let Some(h) = err_handle {
            let _ = h.await;
        }

        if let Ok(mut guard) = bg_manager.lock() {
            guard.remove(&bg_build_id);
        }

        let duration_ms = started_instant.elapsed().as_millis() as u64;
        let was_cancelled = cancelled.load(Ordering::SeqCst);

        let (status, exit_code, artifacts, error_message) = if was_cancelled {
            emit_log(&bg_app, &bg_build_id, "system", "构建已被用户手动中断。".to_string());
            ("cancelled".to_string(), None, vec![], None)
        } else {
            match wait_result {
                Ok(exit_status) => {
                    let code = exit_status.code();
                    if exit_status.success() {
                        let found = scan_build_artifacts(
                            Path::new(&bg_project_path),
                            &bg_module_rel,
                            build_start_ms,
                            &bg_gradle_args,
                        );
                        emit_log(
                            &bg_app,
                            &bg_build_id,
                            "system",
                            if found.is_empty() {
                                "任务执行成功！".to_string()
                            } else {
                                format!("构建成功！已定位 {} 个产物，可在下方一键打开所在目录。", found.len())
                            },
                        );
                        ("success".to_string(), code, found, None)
                    } else {
                        let msg = format!("Gradle 构建失败（退出码 {:?}）", code);
                        emit_log(&bg_app, &bg_build_id, "system", msg.clone());
                        ("failed".to_string(), code, vec![], Some(msg))
                    }
                }
                Err(e) => {
                    let msg = format!("等待构建进程结束失败: {}", e);
                    emit_log(&bg_app, &bg_build_id, "system", msg.clone());
                    ("failed".to_string(), None, vec![], Some(msg))
                }
            }
        };

        let _ = bg_app.emit(
            "build:finished",
            BuildFinishedEvent {
                build_id: bg_build_id,
                status,
                exit_code,
                duration_ms,
                artifacts,
                error_message,
            },
        );
    });

    Ok(build_id)
}

pub fn cancel_build(
    manager: &Arc<Mutex<HashMap<String, ActiveBuild>>>,
    build_id: &str,
) -> Result<(), String> {
    let (pid, cancelled) = {
        let guard = manager.lock().map_err(|_| "内部状态锁异常".to_string())?;
        let Some(active) = guard.get(build_id) else {
            return Err("当前构建已结束或不存在".to_string());
        };
        (active.pid, active.cancelled.clone())
    };

    cancelled.store(true, Ordering::SeqCst);

    #[cfg(unix)]
    {
        let pgid = -(pid as libc::pid_t);
        unsafe {
            libc::kill(pgid, libc::SIGTERM);
        }
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            unsafe {
                libc::kill(pgid, libc::SIGKILL);
            }
        });
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }

    Ok(())
}

pub fn stop_gradle_daemons(project_path: &str, env_status: &EnvStatus) -> Result<String, String> {
    let path = Path::new(project_path);
    let gradlew = ensure_gradlew_executable(path)?;

    let mut cmd = if cfg!(windows) {
        let gradlew_str = gradlew.to_string_lossy().into_owned();
        let mut c = std::process::Command::new("cmd");
        c.args(["/C", &gradlew_str, "--stop"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(CREATE_NO_WINDOW);
        }
        c
    } else {
        let mut c = std::process::Command::new(&gradlew);
        c.arg("--stop");
        c
    };

    cmd.current_dir(path);
    apply_env_to_std_cmd(&mut cmd, env_status);

    let out = cmd
        .output()
        .map_err(|e| format!("执行 gradlew --stop 失败: {}", e))?;

    let stdout = decode_process_bytes(&out.stdout);
    let stderr = decode_process_bytes(&out.stderr);
    if out.status.success() {
        Ok(stdout.trim().to_string())
    } else {
        Err(format!(
            "停止 Gradle Daemon 失败: {}",
            if !stderr.trim().is_empty() {
                stderr.trim()
            } else {
                stdout.trim()
            }
        ))
    }
}
