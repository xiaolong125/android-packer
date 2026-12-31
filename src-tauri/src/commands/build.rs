use crate::core::config;
use crate::core::env_detector::detect_environment;
use crate::core::gradle_runner::{self, BuildManager};
use crate::core::ios_flutter;
use crate::core::toolchain_installer;
use crate::models::{BuildRequest, FlutterBuildRequest, IosBuildRequest};
use std::path::Path;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn start_build(
    app: AppHandle,
    state: State<'_, BuildManager>,
    request: BuildRequest,
) -> Result<String, String> {
    let cfg = config::load_config(&app);
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    let project_path = request.project_path.clone();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            Some(Path::new(&project_path)),
            tc_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("检测打包环境失败: {}", e))?;

    gradle_runner::start_build(app, state.active.clone(), request, env_status)
}

#[tauri::command]
pub async fn start_ios_build(
    app: AppHandle,
    state: State<'_, BuildManager>,
    request: IosBuildRequest,
) -> Result<String, String> {
    let cfg = config::load_config(&app);
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    let project_path = request.project_path.clone();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            Some(Path::new(&project_path)),
            tc_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("检测 iOS 环境失败: {}", e))?;

    ios_flutter::start_ios_build(app, state.active.clone(), request, env_status)
}

#[tauri::command]
pub async fn start_flutter_build(
    app: AppHandle,
    state: State<'_, BuildManager>,
    request: FlutterBuildRequest,
) -> Result<String, String> {
    let cfg = config::load_config(&app);
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    let project_path = request.project_path.clone();
    let env_status = tauri::async_runtime::spawn_blocking(move || {
        detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            Some(Path::new(&project_path)),
            tc_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("检测 Flutter 环境失败: {}", e))?;

    ios_flutter::start_flutter_build(app, state.active.clone(), request, env_status)
}

#[tauri::command]
pub async fn cancel_build(state: State<'_, BuildManager>, build_id: String) -> Result<(), String> {
    gradle_runner::cancel_build(&state.active, &build_id)
}

#[tauri::command]
pub async fn stop_gradle_daemons(app: AppHandle, project_path: String) -> Result<String, String> {
    let cfg = config::load_config(&app);
    let tc_dir = toolchain_installer::toolchains_root(&app).ok();
    let env_status = detect_environment(
        cfg.custom_java_home.as_deref(),
        cfg.custom_android_sdk.as_deref(),
        cfg.custom_flutter_sdk.as_deref(),
        Some(Path::new(&project_path)),
        tc_dir.as_deref(),
    );

    tauri::async_runtime::spawn_blocking(move || {
        gradle_runner::stop_gradle_daemons(&project_path, &env_status)
    })
    .await
    .map_err(|e| format!("停止 Daemon 异常: {}", e))?
}

#[tauri::command]
pub fn reveal_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| format!("无法打开目录: {}", e))
}
