use crate::core::config;
use crate::core::env_detector::detect_environment;
use crate::core::toolchain_installer;
use crate::models::{AppConfig, EnvStatus};
use std::path::Path;
use tauri::AppHandle;

#[tauri::command]
pub async fn check_environment(
    app: AppHandle,
    project_path: Option<String>,
) -> Result<EnvStatus, String> {
    let cfg = config::load_config(&app);
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            project_path.as_deref().map(Path::new),
            tc_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("检测环境失败: {}", e))
}

#[tauri::command]
pub async fn save_env_config(
    app: AppHandle,
    custom_java_home: Option<String>,
    custom_android_sdk: Option<String>,
    custom_flutter_sdk: Option<String>,
    project_path: Option<String>,
) -> Result<(AppConfig, EnvStatus), String> {
    let cfg = config::update_env_overrides(
        &app,
        custom_java_home,
        custom_android_sdk,
        custom_flutter_sdk,
    )?;
    let cfg_clone = cfg.clone();
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg_clone.custom_java_home.as_deref(),
            cfg_clone.custom_android_sdk.as_deref(),
            cfg_clone.custom_flutter_sdk.as_deref(),
            project_path.as_deref().map(Path::new),
            tc_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("重新检测环境失败: {}", e))?;

    Ok((cfg, env_status))
}

#[tauri::command]
pub async fn install_portable_jdk(
    app: AppHandle,
    major_version: u32,
    project_path: Option<String>,
) -> Result<(AppConfig, EnvStatus), String> {
    toolchain_installer::install_portable_jdk(app, major_version, project_path).await
}

#[tauri::command]
pub async fn install_cmdline_tools(
    app: AppHandle,
    project_path: Option<String>,
) -> Result<(AppConfig, EnvStatus), String> {
    toolchain_installer::install_cmdline_tools(app, project_path).await
}
