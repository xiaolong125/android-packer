use crate::core::config;
use crate::core::env_detector::detect_environment;
use crate::core::gradle_parser::{
    extract_project_signing_configs, fetch_all_gradle_tasks, refresh_variants_via_gradle,
};
use crate::core::ios_flutter;
use crate::models::{
    AppConfig, DroppedPathInfo, GradleTaskGroup, IosSigningIdentity, ProjectInfo,
    ProjectSigningConfig,
};
use std::path::Path;
use tauri::AppHandle;

#[tauri::command]
pub fn get_project_signing_configs(
    project_path: String,
    module_relative_path: String,
) -> Vec<ProjectSigningConfig> {
    extract_project_signing_configs(Path::new(&project_path), &module_relative_path)
}

#[tauri::command]
pub fn inspect_dropped_path(path: String) -> DroppedPathInfo {
    let p = Path::new(&path);
    DroppedPathInfo {
        exists: p.exists(),
        is_dir: p.is_dir(),
        is_file: p.is_file(),
        parent: p.parent().map(|parent| parent.to_string_lossy().to_string()),
        file_name: p.file_name().map(|n| n.to_string_lossy().to_string()),
        path,
    }
}

#[tauri::command]
pub fn get_app_config(app: AppHandle) -> AppConfig {
    config::load_config(&app)
}

#[tauri::command]
pub async fn open_android_project(app: AppHandle, path: String) -> Result<ProjectInfo, String> {
    let project_info = tauri::async_runtime::spawn_blocking(move || {
        ios_flutter::scan_any_project(Path::new(&path))
    })
    .await
    .map_err(|e| format!("扫描项目异常: {}", e))??;

    let _ = config::upsert_recent_project(
        &app,
        &project_info.path,
        &project_info.name,
        &project_info.project_kind,
    );
    Ok(project_info)
}

#[tauri::command]
pub async fn list_ios_signing_identities() -> Result<Vec<IosSigningIdentity>, String> {
    tauri::async_runtime::spawn_blocking(ios_flutter::list_ios_signing_identities)
        .await
        .map_err(|e| format!("读取 iOS 签名证书失败: {}", e))
}

#[tauri::command]
pub fn remove_recent_project(app: AppHandle, path: String) -> Result<AppConfig, String> {
    config::remove_recent_project(&app, &path)
}

#[tauri::command]
pub fn reorder_recent_projects(app: AppHandle, paths: Vec<String>) -> Result<AppConfig, String> {
    config::reorder_recent_projects(&app, paths)
}

#[tauri::command]
pub async fn sync_module_variants(
    app: AppHandle,
    project_path: String,
    module_name: String,
) -> Result<Vec<String>, String> {
    let cfg = config::load_config(&app);
    let tc_dir = crate::core::toolchain_installer::toolchains_root(&app).ok();
    let env_status = detect_environment(
        cfg.custom_java_home.as_deref(),
        cfg.custom_android_sdk.as_deref(),
        cfg.custom_flutter_sdk.as_deref(),
        Some(Path::new(&project_path)),
        tc_dir.as_deref(),
    );

    tauri::async_runtime::spawn_blocking(move || {
        refresh_variants_via_gradle(Path::new(&project_path), &module_name, &env_status)
    })
    .await
    .map_err(|e| format!("同步变体任务异常: {}", e))?
}

#[tauri::command]
pub async fn list_gradle_tasks(
    app: AppHandle,
    project_path: String,
    module_name: String,
) -> Result<Vec<GradleTaskGroup>, String> {
    let cfg = config::load_config(&app);
    let tc_dir = crate::core::toolchain_installer::toolchains_root(&app).ok();
    let env_status = detect_environment(
        cfg.custom_java_home.as_deref(),
        cfg.custom_android_sdk.as_deref(),
        cfg.custom_flutter_sdk.as_deref(),
        Some(Path::new(&project_path)),
        tc_dir.as_deref(),
    );

    tauri::async_runtime::spawn_blocking(move || {
        fetch_all_gradle_tasks(Path::new(&project_path), &module_name, &env_status)
    })
    .await
    .map_err(|e| format!("获取 Gradle 任务异常: {}", e))?
}
