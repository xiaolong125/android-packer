use crate::models::{AppConfig, SavedProject};
use chrono::Utc;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用配置目录: {}", e))?;
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败: {}", e))?;
    }
    Ok(dir.join("config.json"))
}

pub fn load_config(app: &AppHandle) -> AppConfig {
    let Ok(path) = config_file_path(app) else {
        return AppConfig::default();
    };
    let Ok(content) = fs::read_to_string(path) else {
        return AppConfig::default();
    };
    serde_json::from_str(&content).unwrap_or_default()
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let path = config_file_path(app)?;
    let content =
        serde_json::to_string_pretty(config).map_err(|e| format!("序列化配置失败: {}", e))?;
    fs::write(path, content).map_err(|e| format!("写入配置文件失败: {}", e))
}

pub fn upsert_recent_project(
    app: &AppHandle,
    path: &str,
    name: &str,
    kind: &str,
) -> Result<AppConfig, String> {
    let mut cfg = load_config(app);
    let now = Utc::now().timestamp_millis();

    if let Some(existing) = cfg.recent_projects.iter_mut().find(|p| p.path == path) {
        existing.name = name.to_string();
        existing.last_opened = now;
        existing.kind = kind.to_string();
    } else {
        cfg.recent_projects.insert(
            0,
            SavedProject {
                path: path.to_string(),
                name: name.to_string(),
                last_opened: now,
                kind: kind.to_string(),
            },
        );
        cfg.recent_projects.truncate(20);
    }

    save_config(app, &cfg)?;
    Ok(cfg)
}

pub fn remove_recent_project(app: &AppHandle, path: &str) -> Result<AppConfig, String> {
    let mut cfg = load_config(app);
    cfg.recent_projects.retain(|p| p.path != path);
    save_config(app, &cfg)?;
    Ok(cfg)
}

pub fn reorder_recent_projects(app: &AppHandle, paths: Vec<String>) -> Result<AppConfig, String> {
    let mut cfg = load_config(app);
    let mut reordered = Vec::with_capacity(cfg.recent_projects.len());
    for target in paths {
        if let Some(pos) = cfg.recent_projects.iter().position(|p| p.path == target) {
            reordered.push(cfg.recent_projects.remove(pos));
        }
    }
    reordered.extend(cfg.recent_projects);
    cfg.recent_projects = reordered;
    save_config(app, &cfg)?;
    Ok(cfg)
}

pub fn update_env_overrides(
    app: &AppHandle,
    custom_java_home: Option<String>,
    custom_android_sdk: Option<String>,
    custom_flutter_sdk: Option<String>,
) -> Result<AppConfig, String> {
    let mut cfg = load_config(app);
    let clean_opt = |opt: Option<String>| {
        opt.and_then(|s| {
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        })
    };
    cfg.custom_java_home = clean_opt(custom_java_home);
    cfg.custom_android_sdk = clean_opt(custom_android_sdk);
    cfg.custom_flutter_sdk = clean_opt(custom_flutter_sdk);
    save_config(app, &cfg)?;
    Ok(cfg)
}
