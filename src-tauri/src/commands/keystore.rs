use crate::core::config;
use crate::core::env_detector::detect_environment;
use crate::core::keystore_gen;
use crate::models::{JksGenerateRequest, JksInfoResult, JksInspectRequest};
use tauri::AppHandle;

#[tauri::command]
pub async fn generate_jks(
    app: AppHandle,
    request: JksGenerateRequest,
) -> Result<JksInfoResult, String> {
    let cfg = config::load_config(&app);
    let tc_dir = crate::core::toolchain_installer::toolchains_root(&app).ok();
    tauri::async_runtime::spawn_blocking(move || {
        let env_status = detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            None,
            tc_dir.as_deref(),
        );
        let keytool = env_status.keytool_path.ok_or_else(|| {
            "未检测到 JDK 内置的 keytool，请先在左下角「环境配置」中配置或一键下载便携 JDK"
                .to_string()
        })?;
        keystore_gen::generate_jks(&request, &keytool)
    })
    .await
    .map_err(|e| format!("生成 JKS 任务异常: {}", e))?
}

#[tauri::command]
pub async fn inspect_jks(
    app: AppHandle,
    request: JksInspectRequest,
) -> Result<JksInfoResult, String> {
    let cfg = config::load_config(&app);
    let tc_dir = crate::core::toolchain_installer::toolchains_root(&app).ok();
    tauri::async_runtime::spawn_blocking(move || {
        let env_status = detect_environment(
            cfg.custom_java_home.as_deref(),
            cfg.custom_android_sdk.as_deref(),
            cfg.custom_flutter_sdk.as_deref(),
            None,
            tc_dir.as_deref(),
        );
        let keytool = env_status.keytool_path.ok_or_else(|| {
            "未检测到 JDK 内置的 keytool，请先在「环境配置」中配置或一键下载便携 JDK".to_string()
        })?;
        keystore_gen::inspect_jks(&request, &keytool)
    })
    .await
    .map_err(|e| format!("读取 JKS 任务异常: {}", e))?
}
