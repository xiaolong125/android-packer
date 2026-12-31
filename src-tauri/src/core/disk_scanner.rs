use crate::models::{
    DiskEntryItem, DiskQuickTarget, DiskScanProgressEvent, DiskScanRequest, DiskScanResult,
};
use std::cmp::{Ordering, Reverse};
use std::collections::{BinaryHeap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const MAX_STORED_FILES_PER_DIR: usize = 200;
const PROGRESS_EMIT_INTERVAL_MS: u128 = 120;

#[derive(Default)]
pub struct DiskScanManager {
    active_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    last_scan: Mutex<Option<CachedScanTree>>,
}

struct CachedScanTree {
    scan_id: String,
    total_bytes: u64,
    children_by_dir: HashMap<String, Vec<DiskEntryItem>>,
}

impl DiskScanManager {
    pub fn register_scan(&self, scan_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.active_cancels.lock() {
            // Cancel any previous running scans so we don't thrash disk IO
            for prev in map.values() {
                prev.store(true, AtomicOrdering::Relaxed);
            }
            map.insert(scan_id.to_string(), Arc::clone(&flag));
        }
        flag
    }

    pub fn cancel_scan(&self, scan_id: &str) -> bool {
        if let Ok(map) = self.active_cancels.lock() {
            if let Some(flag) = map.get(scan_id) {
                flag.store(true, AtomicOrdering::Relaxed);
                return true;
            }
        }
        false
    }

    pub fn finish_scan(&self, scan_id: &str) {
        if let Ok(mut map) = self.active_cancels.lock() {
            map.remove(scan_id);
        }
    }

    fn save_cache(&self, tree: CachedScanTree) {
        if let Ok(mut guard) = self.last_scan.lock() {
            *guard = Some(tree);
        }
    }

    pub fn get_children(&self, scan_id: &str, dir_path: &str) -> Result<Vec<DiskEntryItem>, String> {
        let guard = self
            .last_scan
            .lock()
            .map_err(|_| "无法访问扫描缓存".to_string())?;
        let cache = guard
            .as_ref()
            .ok_or_else(|| "当前没有可用的扫描缓存，请重新扫描".to_string())?;
        if cache.scan_id != scan_id {
            return Err("扫描结果已过期，请重新扫描".to_string());
        }
        Ok(cache
            .children_by_dir
            .get(dir_path)
            .cloned()
            .unwrap_or_default())
    }

    pub fn remove_trashed_entry(&self, target_path: &str) {
        if let Ok(mut guard) = self.last_scan.lock() {
            if let Some(cache) = guard.as_mut() {
                let mut removed_bytes: u64 = 0;
                for list in cache.children_by_dir.values_mut() {
                    if let Some(pos) = list.iter().position(|item| item.path == target_path) {
                        removed_bytes = list[pos].size_bytes;
                        list.remove(pos);
                        break;
                    }
                }
                cache.children_by_dir.remove(target_path);
                if removed_bytes > 0 {
                    cache.total_bytes = cache.total_bytes.saturating_sub(removed_bytes);
                }
            }
        }
    }
}

#[derive(Clone)]
struct RankedItem {
    size_bytes: u64,
    item: DiskEntryItem,
}

impl PartialEq for RankedItem {
    fn eq(&self, other: &Self) -> bool {
        self.size_bytes == other.size_bytes && self.item.path == other.item.path
    }
}

impl Eq for RankedItem {}

impl PartialOrd for RankedItem {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for RankedItem {
    fn cmp(&self, other: &Self) -> Ordering {
        self.size_bytes
            .cmp(&other.size_bytes)
            .then_with(|| self.item.path.cmp(&other.item.path))
    }
}

struct ScanState<'a> {
    scan_id: String,
    min_size_bytes: u64,
    max_results: usize,
    skip_hidden: bool,
    cancel: Arc<AtomicBool>,
    app: Option<&'a AppHandle>,
    scanned_files: u64,
    scanned_dirs: u64,
    total_bytes: u64,
    skipped_errors: u64,
    last_emit: Instant,
    top_files: BinaryHeap<Reverse<RankedItem>>,
    top_dirs: BinaryHeap<Reverse<RankedItem>>,
    children_by_dir: HashMap<String, Vec<DiskEntryItem>>,
}

impl<'a> ScanState<'a> {
    fn maybe_emit_progress(&mut self, current_path: &Path) {
        if self.last_emit.elapsed().as_millis() < PROGRESS_EMIT_INTERVAL_MS {
            return;
        }
        self.last_emit = Instant::now();
        if let Some(app) = self.app {
            let _ = app.emit(
                "disk:progress",
                DiskScanProgressEvent {
                    scan_id: self.scan_id.clone(),
                    scanned_files: self.scanned_files,
                    scanned_dirs: self.scanned_dirs,
                    total_bytes: self.total_bytes,
                    current_path: current_path.to_string_lossy().into_owned(),
                },
            );
        }
    }

    fn push_top(heap: &mut BinaryHeap<Reverse<RankedItem>>, max_results: usize, item: DiskEntryItem) {
        if max_results == 0 {
            return;
        }
        let ranked = RankedItem {
            size_bytes: item.size_bytes,
            item,
        };
        if heap.len() < max_results {
            heap.push(Reverse(ranked));
        } else if let Some(min_entry) = heap.peek() {
            if ranked.size_bytes > min_entry.0.size_bytes {
                heap.pop();
                heap.push(Reverse(ranked));
            }
        }
    }
}

fn should_skip_system_path(_path: &Path) -> bool {
    #[cfg(unix)]
    {
        let s = _path.to_string_lossy();
        if s == "/dev"
            || s == "/proc"
            || s == "/sys"
            || s == "/System/Volumes/Data"
            || s == "/System/Volumes/VM"
            || s == "/System/Volumes/Preboot"
        {
            return true;
        }
    }
    false
}

fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

fn modified_unix_secs(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn scan_dir_recursive(dir: &Path, is_root: bool, state: &mut ScanState<'_>) -> (u64, u64, u64) {
    if state.cancel.load(AtomicOrdering::Relaxed) {
        return (0, 0, 0);
    }

    state.scanned_dirs += 1;
    state.maybe_emit_progress(dir);

    let read_dir = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(_) => {
            state.skipped_errors += 1;
            return (0, 0, 0);
        }
    };

    let dir_str = dir.to_string_lossy().into_owned();
    let mut total_size: u64 = 0;
    let mut own_files_size: u64 = 0;
    let mut total_files: u64 = 0;

    let mut subdirs: Vec<DiskEntryItem> = Vec::new();
    let mut direct_files: Vec<DiskEntryItem> = Vec::new();

    for entry_res in read_dir {
        if state.cancel.load(AtomicOrdering::Relaxed) {
            break;
        }
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => {
                state.skipped_errors += 1;
                continue;
            }
        };

        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();

        if state.skip_hidden && is_hidden_name(&name) {
            continue;
        }

        let ft = match entry.file_type() {
            Ok(t) => t,
            Err(_) => {
                state.skipped_errors += 1;
                continue;
            }
        };

        // Never follow symlinks to avoid cycles and double-counting
        if ft.is_symlink() {
            continue;
        }

        if ft.is_dir() {
            if should_skip_system_path(&path) {
                continue;
            }
            let (sub_size, sub_own, sub_files) = scan_dir_recursive(&path, false, state);
            total_size = total_size.saturating_add(sub_size);
            total_files = total_files.saturating_add(sub_files);

            let modified_at = entry
                .metadata()
                .map(|m| modified_unix_secs(&m))
                .unwrap_or(0);

            let item = DiskEntryItem {
                path: path.to_string_lossy().into_owned(),
                name,
                parent_path: dir_str.clone(),
                size_bytes: sub_size,
                own_bytes: sub_own,
                is_dir: true,
                file_count: sub_files,
                modified_at,
                extension: None,
                percent_of_root: 0.0,
            };

            if sub_size >= state.min_size_bytes {
                ScanState::push_top(&mut state.top_dirs, state.max_results, item.clone());
            }
            subdirs.push(item);
        } else if ft.is_file() {
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => {
                    state.skipped_errors += 1;
                    continue;
                }
            };
            let file_size = meta.len();
            let modified_at = modified_unix_secs(&meta);
            let extension = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase());

            total_size = total_size.saturating_add(file_size);
            own_files_size = own_files_size.saturating_add(file_size);
            total_files += 1;
            state.scanned_files += 1;
            state.total_bytes = state.total_bytes.saturating_add(file_size);

            if state.scanned_files % 256 == 0 {
                state.maybe_emit_progress(&path);
            }

            let item = DiskEntryItem {
                path: path.to_string_lossy().into_owned(),
                name,
                parent_path: dir_str.clone(),
                size_bytes: file_size,
                own_bytes: file_size,
                is_dir: false,
                file_count: 1,
                modified_at,
                extension,
                percent_of_root: 0.0,
            };

            if file_size >= state.min_size_bytes {
                ScanState::push_top(&mut state.top_files, state.max_results, item.clone());
            }
            direct_files.push(item);
        }
    }

    // Keep all subdirectories + largest direct files per directory to bound cache memory
    if direct_files.len() > MAX_STORED_FILES_PER_DIR {
        direct_files.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        direct_files.truncate(MAX_STORED_FILES_PER_DIR);
    }

    let mut combined = subdirs;
    combined.extend(direct_files);
    combined.sort_by(|a, b| {
        b.size_bytes
            .cmp(&a.size_bytes)
            .then_with(|| a.name.cmp(&b.name))
    });

    // Always store root; store non-empty subdirectories for instant drill-down
    if is_root || !combined.is_empty() {
        state.children_by_dir.insert(dir_str, combined);
    }

    (total_size, own_files_size, total_files)
}

fn fill_percentages(items: &mut [DiskEntryItem], root_total: u64) {
    if root_total == 0 {
        for item in items {
            item.percent_of_root = 0.0;
        }
        return;
    }
    let denom = root_total as f64;
    for item in items {
        item.percent_of_root = ((item.size_bytes as f64 / denom) * 100.0) as f32;
    }
}

fn run_scan_core(
    scan_id: String,
    req: &DiskScanRequest,
    cancel: Arc<AtomicBool>,
    app: Option<&AppHandle>,
) -> Result<(DiskScanResult, CachedScanTree), String> {
    let raw_path = PathBuf::from(req.root_path.trim());
    if !raw_path.exists() {
        return Err(format!("目录不存在：{}", req.root_path));
    }
    let root_path = if raw_path.is_file() {
        raw_path
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "无法确定目标文件夹".to_string())?
    } else {
        raw_path
    };

    let started = Instant::now();
    let max_results = req.max_results.clamp(10, 500);

    let mut state = ScanState {
        scan_id: scan_id.clone(),
        min_size_bytes: req.min_size_bytes,
        max_results,
        skip_hidden: req.skip_hidden,
        cancel: Arc::clone(&cancel),
        app,
        scanned_files: 0,
        scanned_dirs: 0,
        total_bytes: 0,
        skipped_errors: 0,
        last_emit: Instant::now() - Duration::from_secs(1),
        top_files: BinaryHeap::new(),
        top_dirs: BinaryHeap::new(),
        children_by_dir: HashMap::new(),
    };

    let (root_bytes, _own, root_files) = scan_dir_recursive(&root_path, true, &mut state);
    let cancelled = cancel.load(AtomicOrdering::Relaxed);
    let duration_ms = started.elapsed().as_millis() as u64;
    let root_str = root_path.to_string_lossy().into_owned();

    // Update percent_of_root across cached children
    for children in state.children_by_dir.values_mut() {
        fill_percentages(children, root_bytes);
    }

    let direct_children = state
        .children_by_dir
        .get(&root_str)
        .cloned()
        .unwrap_or_default();

    let mut top_dirs: Vec<DiskEntryItem> = state
        .top_dirs
        .into_iter()
        .map(|rev| rev.0.item)
        .collect();
    top_dirs.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    fill_percentages(&mut top_dirs, root_bytes);

    let mut top_files: Vec<DiskEntryItem> = state
        .top_files
        .into_iter()
        .map(|rev| rev.0.item)
        .collect();
    top_files.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
    fill_percentages(&mut top_files, root_bytes);

    let result = DiskScanResult {
        scan_id: scan_id.clone(),
        root_path: root_str.clone(),
        total_bytes: root_bytes,
        total_files: root_files,
        total_dirs: state.scanned_dirs,
        skipped_errors: state.skipped_errors,
        duration_ms,
        cancelled,
        direct_children,
        top_dirs,
        top_files,
    };

    let cache = CachedScanTree {
        scan_id,
        total_bytes: root_bytes,
        children_by_dir: state.children_by_dir,
    };

    Ok((result, cache))
}

pub async fn start_scan(
    app: AppHandle,
    manager: &DiskScanManager,
    req: DiskScanRequest,
) -> Result<DiskScanResult, String> {
    let scan_id = Uuid::new_v4().to_string();
    let cancel = manager.register_scan(&scan_id);

    // Emit initial progress event so frontend learns the active scan_id immediately
    let _ = app.emit(
        "disk:progress",
        DiskScanProgressEvent {
            scan_id: scan_id.clone(),
            scanned_files: 0,
            scanned_dirs: 0,
            total_bytes: 0,
            current_path: req.root_path.clone(),
        },
    );

    let scan_id_bg = scan_id.clone();
    let app_bg = app.clone();
    let outcome = tokio::task::spawn_blocking(move || {
        run_scan_core(scan_id_bg, &req, cancel, Some(&app_bg))
    })
    .await
    .map_err(|e| format!("扫描线程异常：{e}"))?;

    manager.finish_scan(&scan_id);

    match outcome {
        Ok((result, cache)) => {
            manager.save_cache(cache);
            Ok(result)
        }
        Err(err) => Err(err),
    }
}

pub fn get_quick_targets(android_sdk: Option<&str>) -> Vec<DiskQuickTarget> {
    let mut targets = Vec::new();
    let Some(home) = dirs::home_dir() else {
        return targets;
    };

    let push_if_exists = |list: &mut Vec<DiskQuickTarget>,
                          id: &str,
                          label: &str,
                          path: PathBuf,
                          description: &str| {
        if path.exists() && path.is_dir() {
            list.push(DiskQuickTarget {
                id: id.to_string(),
                label: label.to_string(),
                path: path.to_string_lossy().into_owned(),
                description: description.to_string(),
            });
        }
    };

    push_if_exists(
        &mut targets,
        "gradle-cache",
        "Gradle 缓存",
        home.join(".gradle"),
        "依赖与 Wrapper 缓存（常占数 GB）",
    );

    #[cfg(target_os = "macos")]
    {
        push_if_exists(
            &mut targets,
            "xcode-derived",
            "Xcode DerivedData",
            home.join("Library/Developer/Xcode/DerivedData"),
            "Xcode 编译中间产物",
        );
        push_if_exists(
            &mut targets,
            "xcode-archives",
            "Xcode Archives",
            home.join("Library/Developer/Xcode/Archives"),
            "历史 iOS 归档包 (.xcarchive)",
        );
        push_if_exists(
            &mut targets,
            "cocoapods-cache",
            "CocoaPods 缓存",
            home.join("Library/Caches/CocoaPods"),
            "iOS Pods 下载缓存",
        );
    }

    if let Some(sdk) = android_sdk {
        let sdk_path = PathBuf::from(sdk);
        push_if_exists(
            &mut targets,
            "android-sdk",
            "Android SDK",
            sdk_path,
            "NDK、模拟器和平台镜像",
        );
    }

    push_if_exists(
        &mut targets,
        "pub-cache",
        "Flutter Pub 缓存",
        home.join(".pub-cache"),
        "Dart / Flutter 第三方包缓存",
    );

    if let Some(dl) = dirs::download_dir() {
        push_if_exists(
            &mut targets,
            "downloads",
            "下载目录",
            dl,
            "日常下载的安装包与压缩文件",
        );
    }

    push_if_exists(
        &mut targets,
        "home",
        "用户主目录",
        home,
        "全盘排查个人目录大文件",
    );

    targets
}

pub fn move_to_trash(path: &str) -> Result<(), String> {
    let target = Path::new(path);
    if !target.exists() {
        return Err("文件或文件夹已不存在".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "tell application \"Finder\" to delete POSIX file (item 1 of argv)",
                "-e",
                "end run",
                "--",
                path,
            ])
            .output()
            .map_err(|e| format!("调用废纸篓失败：{e}"))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("移到废纸篓失败：{}", err.trim()));
        }
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let script = r#"
Add-Type -AssemblyName Microsoft.VisualBasic
$p = $env:AP_TRASH_PATH
if (Test-Path -LiteralPath $p -PathType Container) {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
} else {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
}
"#;
        let output = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("AP_TRASH_PATH", path)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("调用回收站失败：{e}"))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("移到回收站失败：{}", err.trim()));
        }
        return Ok(());
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = path;
        Err("当前系统暂不支持移到废纸篓，请点击「定位」手动清理".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_nested_directories_and_ranks_correctly() {
        let base = std::env::temp_dir().join(format!("ap_disk_scan_test_{}", Uuid::new_v4()));
        let big_dir = base.join("build").join("outputs");
        let small_dir = base.join("src");
        fs::create_dir_all(&big_dir).unwrap();
        fs::create_dir_all(&small_dir).unwrap();

        fs::write(big_dir.join("app-release.apk"), vec![1u8; 4096]).unwrap();
        fs::write(big_dir.join("app-debug.apk"), vec![2u8; 2048]).unwrap();
        fs::write(small_dir.join("Main.kt"), vec![3u8; 512]).unwrap();
        fs::write(base.join("root.bin"), vec![4u8; 1024]).unwrap();

        let req = DiskScanRequest {
            root_path: base.to_string_lossy().into_owned(),
            min_size_bytes: 0,
            max_results: 20,
            skip_hidden: false,
        };

        let cancel = Arc::new(AtomicBool::new(false));
        let (res, cache) = run_scan_core("test-1".into(), &req, cancel, None).unwrap();

        assert!(!res.cancelled);
        assert_eq!(res.total_bytes, 4096 + 2048 + 512 + 1024);
        assert_eq!(res.total_files, 4);
        assert_eq!(res.direct_children.len(), 3); // build, root.bin, src
        assert_eq!(res.direct_children[0].name, "build");
        assert_eq!(res.direct_children[0].size_bytes, 6144);
        assert_eq!(res.direct_children[1].name, "root.bin");
        assert_eq!(res.direct_children[2].name, "src");

        assert_eq!(res.top_files[0].name, "app-release.apk");
        assert_eq!(res.top_files[0].size_bytes, 4096);
        assert_eq!(res.top_files[0].extension.as_deref(), Some("apk"));

        assert_eq!(res.top_dirs[0].size_bytes, 6144);
        let outputs_children = cache
            .children_by_dir
            .get(&big_dir.to_string_lossy().into_owned())
            .unwrap();
        assert_eq!(outputs_children.len(), 2);
        assert_eq!(outputs_children[0].name, "app-release.apk");

        let _ = fs::remove_dir_all(&base);
    }
}
