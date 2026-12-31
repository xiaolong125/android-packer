use crate::core::disk_scanner::{self, DiskScanManager};
use crate::models::{DiskEntryItem, DiskQuickTarget, DiskScanRequest, DiskScanResult};
use tauri::{AppHandle, State};

#[tauri::command]
pub fn get_disk_quick_targets(android_sdk: Option<String>) -> Vec<DiskQuickTarget> {
    disk_scanner::get_quick_targets(android_sdk.as_deref())
}

#[tauri::command]
pub async fn start_disk_scan(
    app: AppHandle,
    manager: State<'_, DiskScanManager>,
    request: DiskScanRequest,
) -> Result<DiskScanResult, String> {
    disk_scanner::start_scan(app, &manager, request).await
}

#[tauri::command]
pub fn cancel_disk_scan(manager: State<'_, DiskScanManager>, scan_id: String) -> bool {
    manager.cancel_scan(&scan_id)
}

#[tauri::command]
pub fn get_disk_children(
    manager: State<'_, DiskScanManager>,
    scan_id: String,
    dir_path: String,
) -> Result<Vec<DiskEntryItem>, String> {
    manager.get_children(&scan_id, &dir_path)
}

#[tauri::command]
pub async fn trash_disk_item(
    manager: State<'_, DiskScanManager>,
    path: String,
) -> Result<(), String> {
    let target = path.clone();
    tokio::task::spawn_blocking(move || disk_scanner::move_to_trash(&target))
        .await
        .map_err(|e| format!("废纸篓操作异常：{e}"))??;
    manager.remove_trashed_entry(&path);
    Ok(())
}
