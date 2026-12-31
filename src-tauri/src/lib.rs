mod commands;
mod core;
mod models;

use core::gradle_runner::BuildManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(BuildManager::default())
        .invoke_handler(tauri::generate_handler![
            commands::project::get_app_config,
            commands::project::inspect_dropped_path,
            commands::project::get_project_signing_configs,
            commands::project::open_android_project,
            commands::project::list_ios_signing_identities,
            commands::project::remove_recent_project,
            commands::project::reorder_recent_projects,
            commands::project::sync_module_variants,
            commands::project::list_gradle_tasks,
            commands::env::check_environment,
            commands::env::save_env_config,
            commands::env::install_portable_jdk,
            commands::env::install_cmdline_tools,
            commands::build::start_build,
            commands::build::start_ios_build,
            commands::build::start_flutter_build,
            commands::build::cancel_build,
            commands::build::stop_gradle_daemons,
            commands::build::reveal_in_folder,
            commands::keystore::generate_jks,
            commands::keystore::inspect_jks,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
