use crate::core::env_detector::{detect_environment, probe_java_version};
use crate::core::config;
use crate::models::{AppConfig, EnvStatus, ToolchainProgressEvent};
use futures_util::StreamExt;
use regex::Regex;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn toolchains_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {}", e))?
        .join("toolchains");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("创建工具链目录失败: {}", e))?;
    }
    Ok(dir)
}

fn emit_progress(
    app: &AppHandle,
    target: &str,
    stage: &str,
    message: impl Into<String>,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
) {
    let percent = total_bytes.and_then(|total| {
        if total > 0 {
            Some(((downloaded_bytes as f64 / total as f64) * 100.0).min(100.0) as f32)
        } else {
            None
        }
    });
    let _ = app.emit(
        "toolchain:progress",
        ToolchainProgressEvent {
            target: target.to_string(),
            stage: stage.to_string(),
            message: message.into(),
            downloaded_bytes,
            total_bytes,
            percent,
        },
    );
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("AndroidPacker/0.1")
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {}", e))
}

async fn download_file_with_progress(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
    dest_path: &Path,
    target: &str,
    label: &str,
) -> Result<(), String> {
    emit_progress(
        app,
        target,
        "downloading",
        format!("正在连接并下载 {}...", label),
        0,
        None,
    );

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("请求下载 {} 失败: {}", label, e))?;

    if !resp.status().is_success() {
        return Err(format!("下载 {} 失败，HTTP 状态码: {}", label, resp.status()));
    }

    let total_bytes = resp.content_length();
    let mut file =
        File::create(dest_path).map_err(|e| format!("创建临时下载文件失败: {}", e))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("下载 {} 中断: {}", label, e))?;
        file.write_all(&chunk)
            .map_err(|e| format!("写入下载文件失败: {}", e))?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            emit_progress(
                app,
                target,
                "downloading",
                format!("正在下载 {}...", label),
                downloaded,
                total_bytes,
            );
            last_emit = Instant::now();
        }
    }

    file.flush()
        .map_err(|e| format!("刷新下载文件缓存失败: {}", e))?;

    emit_progress(
        app,
        target,
        "downloading",
        format!("{} 下载完成，准备解压...", label),
        downloaded,
        total_bytes.or(Some(downloaded)),
    );

    Ok(())
}

fn extract_tar_gz(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(archive_path).map_err(|e| format!("打开压缩包失败: {}", e))?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);
    archive
        .unpack(dest_dir)
        .map_err(|e| format!("解压 tar.gz 失败: {}", e))
}

fn extract_zip(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(archive_path).map_err(|e| format!("打开 zip 失败: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("解析 zip 压缩包失败: {}", e))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取 zip 条目失败: {}", e))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);

        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {}", e))?;
        } else {
            if let Some(parent) = out_path.parent() {
                if !parent.exists() {
                    fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {}", e))?;
                }
            }
            let mut outfile =
                File::create(&out_path).map_err(|e| format!("创建文件失败: {}", e))?;
            io::copy(&mut entry, &mut outfile).map_err(|e| format!("写出文件失败: {}", e))?;

            #[cfg(unix)]
            {
                if let Some(mode) = entry.unix_mode() {
                    let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
                }
            }
        }
    }

    Ok(())
}

#[cfg(unix)]
fn ensure_bin_dir_executable(bin_dir: &Path) {
    if let Ok(entries) = fs::read_dir(bin_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Ok(meta) = fs::metadata(&p) {
                    let mode = meta.permissions().mode();
                    let _ = fs::set_permissions(&p, fs::Permissions::from_mode(mode | 0o755));
                }
            }
        }
    }
}

fn find_java_home_in_dir(root: &Path) -> Option<PathBuf> {
    let target_bin = if cfg!(windows) { "java.exe" } else { "java" };
    for entry in WalkDir::new(root).max_depth(5).into_iter().flatten() {
        if entry.file_type().is_file()
            && entry.file_name() == target_bin
            && entry
                .path()
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                == Some("bin")
        {
            if let Some(home) = entry.path().parent().and_then(|b| b.parent()) {
                return Some(home.to_path_buf());
            }
        }
    }
    None
}

fn adoptium_jdk_url(major_version: u32) -> Result<(String, &'static str), String> {
    let os = if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        return Err("暂不支持当前操作系统的便携 JDK 自动下载".to_string());
    };

    let arch = if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else if cfg!(target_arch = "x86_64") {
        "x64"
    } else {
        return Err("暂不支持当前 CPU 架构的便携 JDK 自动下载".to_string());
    };

    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    let url = format!(
        "https://api.adoptium.net/v3/binary/latest/{}/ga/{}/{}/jdk/hotspot/normal/eclipse",
        major_version, os, arch
    );
    Ok((url, ext))
}

pub async fn install_portable_jdk(
    app: AppHandle,
    major_version: u32,
    project_path: Option<String>,
) -> Result<(AppConfig, EnvStatus), String> {
    let target = "jdk";
    let major = if major_version == 21 { 21 } else { 17 };
    let (url, ext) = adoptium_jdk_url(major)?;

    let root = toolchains_root(&app)?;
    let install_dir = root.join(format!("jdk-{}", major));
    let tmp_archive = root.join(format!("temurin-jdk-{}.{}", major, ext));
    let staging_dir = root.join(format!("jdk-{}-staging", major));

    let client = build_http_client()?;
    let label = format!("Temurin JDK {} LTS", major);

    if let Err(e) = download_file_with_progress(&app, &client, &url, &tmp_archive, target, &label).await {
        let _ = fs::remove_file(&tmp_archive);
        emit_progress(&app, target, "error", e.clone(), 0, None);
        return Err(e);
    }

    emit_progress(
        &app,
        target,
        "extracting",
        format!("正在解压 {}...", label),
        0,
        None,
    );

    let archive_clone = tmp_archive.clone();
    let staging_clone = staging_dir.clone();
    let install_clone = install_dir.clone();
    let ext_owned = ext.to_string();

    let java_home = tauri::async_runtime::spawn_blocking(move || -> Result<PathBuf, String> {
        if staging_clone.exists() {
            let _ = fs::remove_dir_all(&staging_clone);
        }
        fs::create_dir_all(&staging_clone).map_err(|e| format!("创建临时解压目录失败: {}", e))?;

        if ext_owned == "zip" {
            extract_zip(&archive_clone, &staging_clone)?;
        } else {
            extract_tar_gz(&archive_clone, &staging_clone)?;
        }
        let _ = fs::remove_file(&archive_clone);

        if install_clone.exists() {
            fs::remove_dir_all(&install_clone).map_err(|e| format!("清理旧便携 JDK 目录失败: {}", e))?;
        }
        fs::rename(&staging_clone, &install_clone)
            .map_err(|e| format!("移动便携 JDK 目录失败: {}", e))?;

        let home = find_java_home_in_dir(&install_clone)
            .ok_or_else(|| "解压完成但未找到 bin/java，请重试下载".to_string())?;

        #[cfg(unix)]
        ensure_bin_dir_executable(&home.join("bin"));

        let _ = probe_java_version(&home)
            .ok_or_else(|| format!("便携 JDK 校验失败: {}", home.display()))?;

        Ok(home)
    })
    .await
    .map_err(|e| format!("解压任务异常: {}", e))??;

    let java_home_str = java_home.to_string_lossy().to_string();
    let current_cfg = config::load_config(&app);
    let updated_cfg = config::update_env_overrides(
        &app,
        Some(java_home_str.clone()),
        current_cfg.custom_android_sdk,
        current_cfg.custom_flutter_sdk,
    )?;

    let cfg_clone = updated_cfg.clone();
    let toolchains_dir = root.clone();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg_clone.custom_java_home.as_deref(),
            cfg_clone.custom_android_sdk.as_deref(),
            cfg_clone.custom_flutter_sdk.as_deref(),
            project_path.as_deref().map(Path::new),
            Some(&toolchains_dir),
        )
    })
    .await
    .map_err(|e| format!("刷新环境失败: {}", e))?;

    emit_progress(
        &app,
        target,
        "done",
        format!("便携 JDK {} 安装并启用成功！", major),
        100,
        Some(100),
    );

    Ok((updated_cfg, env_status))
}

async fn resolve_cmdline_tools_url(client: &reqwest::Client) -> String {
    let os_tag = if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(target_os = "windows") {
        "win"
    } else {
        "linux"
    };

    let fallback = format!(
        "https://dl.google.com/android/repository/commandlinetools-{}-11076708_latest.zip",
        os_tag
    );

    let Ok(resp) = client
        .get("https://dl.google.com/android/repository/repository2-3.xml")
        .send()
        .await
    else {
        return fallback;
    };

    let Ok(xml) = resp.text().await else {
        return fallback;
    };

    let pattern = format!(r"commandlinetools-{}-([0-9]+)_latest\.zip", os_tag);
    let Ok(re) = Regex::new(&pattern) else {
        return fallback;
    };

    let mut best: Option<(u64, String)> = None;
    for caps in re.captures_iter(&xml) {
        if let Ok(build_num) = caps[1].parse::<u64>() {
            let filename = caps[0].to_string();
            if best.as_ref().is_none_or(|(b, _)| build_num > *b) {
                best = Some((build_num, filename));
            }
        }
    }

    match best {
        Some((_, filename)) => format!("https://dl.google.com/android/repository/{}", filename),
        None => fallback,
    }
}

fn accept_sdk_licenses_and_setup(sdk_root: &Path, java_home: &str) -> Result<(), String> {
    let bin_name = if cfg!(windows) {
        "sdkmanager.bat"
    } else {
        "sdkmanager"
    };
    let sdkmanager = sdk_root
        .join("cmdline-tools")
        .join("latest")
        .join("bin")
        .join(bin_name);

    if !sdkmanager.is_file() {
        return Ok(());
    }

    let mut cmd = if cfg!(windows) {
        let sm_str = sdkmanager.to_string_lossy().into_owned();
        let mut c = Command::new("cmd");
        c.args([
            "/C",
            &sm_str,
            &format!("--sdk_root={}", sdk_root.to_string_lossy()),
            "--licenses",
        ]);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c
    } else {
        let mut c = Command::new(&sdkmanager);
        c.args([
            &format!("--sdk_root={}", sdk_root.to_string_lossy()),
            "--licenses",
        ]);
        c
    };

    cmd.env("JAVA_HOME", java_home)
        .env("ANDROID_HOME", sdk_root)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Ok(mut child) = cmd.spawn() {
        if let Some(mut stdin) = child.stdin.take() {
            let yes_stream = "y\n".repeat(40);
            let _ = stdin.write_all(yes_stream.as_bytes());
        }
        let _ = child.wait();
    }

    Ok(())
}

pub async fn install_cmdline_tools(
    app: AppHandle,
    project_path: Option<String>,
) -> Result<(AppConfig, EnvStatus), String> {
    let target = "cmdline-tools";
    let root = toolchains_root(&app)?;
    let sdk_root = root.join("android-sdk");
    let tmp_zip = root.join("commandlinetools-latest.zip");
    let staging_dir = root.join("cmdline-tools-staging");

    let client = build_http_client()?;

    emit_progress(
        &app,
        target,
        "resolving",
        "正在获取最新 Android Command-line Tools 下载地址...",
        0,
        None,
    );
    let url = resolve_cmdline_tools_url(&client).await;

    if let Err(e) = download_file_with_progress(
        &app,
        &client,
        &url,
        &tmp_zip,
        target,
        "Android Command-line Tools",
    )
    .await
    {
        let _ = fs::remove_file(&tmp_zip);
        emit_progress(&app, target, "error", e.clone(), 0, None);
        return Err(e);
    }

    emit_progress(
        &app,
        target,
        "extracting",
        "正在解压并配置 cmdline-tools/latest...",
        0,
        None,
    );

    let zip_clone = tmp_zip.clone();
    let staging_clone = staging_dir.clone();
    let sdk_clone = sdk_root.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if staging_clone.exists() {
            let _ = fs::remove_dir_all(&staging_clone);
        }
        fs::create_dir_all(&staging_clone).map_err(|e| format!("创建临时解压目录失败: {}", e))?;

        extract_zip(&zip_clone, &staging_clone)?;
        let _ = fs::remove_file(&zip_clone);

        let extracted_inner = staging_clone.join("cmdline-tools");
        let source_dir = if extracted_inner.is_dir() {
            extracted_inner
        } else {
            staging_clone.clone()
        };

        let target_parent = sdk_clone.join("cmdline-tools");
        let target_latest = target_parent.join("latest");
        fs::create_dir_all(&target_parent).map_err(|e| format!("创建 SDK 目录失败: {}", e))?;
        if target_latest.exists() {
            fs::remove_dir_all(&target_latest)
                .map_err(|e| format!("清理旧 cmdline-tools 目录失败: {}", e))?;
        }

        fs::rename(&source_dir, &target_latest)
            .map_err(|e| format!("配置 cmdline-tools/latest 失败: {}", e))?;
        let _ = fs::remove_dir_all(&staging_clone);

        #[cfg(unix)]
        ensure_bin_dir_executable(&target_latest.join("bin"));

        Ok(())
    })
    .await
    .map_err(|e| format!("解压任务异常: {}", e))??;

    // Auto-accept Android SDK licenses if a JDK is already available
    let current_cfg = config::load_config(&app);
    let pre_env = detect_environment(
        current_cfg.custom_java_home.as_deref(),
        current_cfg.custom_android_sdk.as_deref(),
        current_cfg.custom_flutter_sdk.as_deref(),
        project_path.as_deref().map(Path::new),
        Some(&root),
    );
    if let Some(java_home) = pre_env.java_home {
        emit_progress(
            &app,
            target,
            "configuring",
            "正在自动接受 Android SDK 许可协议...",
            0,
            None,
        );
        let sdk_for_lic = sdk_root.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            accept_sdk_licenses_and_setup(&sdk_for_lic, &java_home)
        })
        .await;
    }

    let sdk_root_str = sdk_root.to_string_lossy().to_string();
    let updated_cfg = config::update_env_overrides(
        &app,
        current_cfg.custom_java_home,
        Some(sdk_root_str),
        current_cfg.custom_flutter_sdk,
    )?;

    let cfg_clone = updated_cfg.clone();
    let toolchains_dir = root.clone();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg_clone.custom_java_home.as_deref(),
            cfg_clone.custom_android_sdk.as_deref(),
            cfg_clone.custom_flutter_sdk.as_deref(),
            project_path.as_deref().map(Path::new),
            Some(&toolchains_dir),
        )
    })
    .await
    .map_err(|e| format!("刷新环境失败: {}", e))?;

    emit_progress(
        &app,
        target,
        "done",
        "Android Command-line Tools 安装并启用成功！",
        100,
        Some(100),
    );

    Ok((updated_cfg, env_status))
}
