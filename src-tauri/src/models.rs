use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub recent_projects: Vec<SavedProject>,
    pub custom_java_home: Option<String>,
    pub custom_android_sdk: Option<String>,
    #[serde(default)]
    pub custom_flutter_sdk: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedProject {
    pub path: String,
    pub name: String,
    pub last_opened: i64,
    #[serde(default = "default_project_kind")]
    pub kind: String,
}

fn default_project_kind() -> String {
    "android".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedJdk {
    pub path: String,
    pub version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvStatus {
    pub java_home: Option<String>,
    pub java_version: Option<String>,
    pub java_source: Option<String>,
    pub keytool_path: Option<String>,
    pub android_sdk: Option<String>,
    pub android_sdk_source: Option<String>,
    pub detected_jdks: Vec<DetectedJdk>,
    pub flutter_path: Option<String>,
    pub flutter_version: Option<String>,
    pub flutter_source: Option<String>,
    pub xcode_version: Option<String>,
    pub pod_path: Option<String>,
    pub host_os: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlavorInfo {
    pub name: String,
    pub dimension: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidModule {
    pub name: String,
    pub relative_path: String,
    pub build_types: Vec<String>,
    pub flavor_dimensions: Vec<String>,
    pub flavors: Vec<FlavorInfo>,
    pub variants: Vec<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IosProjectMeta {
    pub workspace_path: Option<String>,
    pub xcodeproj_path: Option<String>,
    pub has_podfile: bool,
    pub podfile_dir: Option<String>,
    pub schemes: Vec<String>,
    pub configurations: Vec<String>,
    pub detected_team_id: Option<String>,
    pub bundle_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlutterProjectMeta {
    pub package_name: String,
    pub version: Option<String>,
    pub has_android: bool,
    pub has_ios: bool,
    pub flavors: Vec<String>,
    pub ios_meta: Option<IosProjectMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub name: String,
    pub path: String,
    pub project_kind: String,
    pub has_gradlew: bool,
    pub gradle_wrapper_version: Option<String>,
    pub local_sdk_dir: Option<String>,
    pub modules: Vec<AndroidModule>,
    pub ios: Option<IosProjectMeta>,
    pub flutter: Option<FlutterProjectMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum BuildFormat {
    Apk,
    Aab,
    Both,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildRequest {
    pub project_path: String,
    pub module: String,
    pub module_relative_path: String,
    pub variant: String,
    pub format: BuildFormat,
    pub clean: bool,
    pub no_daemon: bool,
    pub extra_args: String,
    pub custom_tasks: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildLogEvent {
    pub build_id: String,
    pub line: String,
    pub stream: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildArtifact {
    pub file_name: String,
    pub file_path: String,
    pub format: String,
    pub size_bytes: u64,
    pub modified_at: i64,
    pub version_name: Option<String>,
    pub version_code: Option<i64>,
    pub variant_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildFinishedEvent {
    pub build_id: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub artifacts: Vec<BuildArtifact>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JksGenerateRequest {
    pub output_path: String,
    pub store_password: String,
    pub key_alias: String,
    pub key_password: String,
    pub validity_years: u32,
    pub key_alg: String,
    pub key_size: u32,
    pub store_type: String,
    pub cn: String,
    pub ou: String,
    pub o: String,
    pub l: String,
    pub st: String,
    pub c: String,
    pub overwrite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JksInspectRequest {
    pub file_path: String,
    pub store_password: String,
    pub key_alias: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JksInfoResult {
    pub file_path: String,
    pub key_alias: String,
    pub store_type: String,
    pub sha1: Option<String>,
    pub sha256: Option<String>,
    pub md5: Option<String>,
    pub key_hash: Option<String>,
    pub owner: Option<String>,
    pub valid_from: Option<String>,
    pub valid_until: Option<String>,
    pub raw_output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedPathInfo {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
    pub is_file: bool,
    pub parent: Option<String>,
    pub file_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSigningConfig {
    pub name: String,
    pub source: String,
    pub store_file: Option<String>,
    pub store_password: Option<String>,
    pub key_alias: Option<String>,
    pub key_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainProgressEvent {
    pub target: String,
    pub stage: String,
    pub message: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleTaskItem {
    pub name: String,
    pub full_task: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleTaskGroup {
    pub name: String,
    pub tasks: Vec<GradleTaskItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IosSigningIdentity {
    pub hash: String,
    pub name: String,
    pub team_id: Option<String>,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IosBuildRequest {
    pub project_path: String,
    pub action: String,
    pub workspace_path: Option<String>,
    pub xcodeproj_path: Option<String>,
    pub scheme: String,
    pub configuration: String,
    pub export_method: String,
    pub team_id: Option<String>,
    pub clean_first: bool,
    pub extra_args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlutterBuildRequest {
    pub project_path: String,
    pub action: String,
    pub flavor: Option<String>,
    pub export_method: Option<String>,
    pub split_per_abi: bool,
    pub clean_first: bool,
    pub extra_args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskQuickTarget {
    pub id: String,
    pub label: String,
    pub path: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskScanRequest {
    pub root_path: String,
    pub min_size_bytes: u64,
    pub max_results: usize,
    #[serde(default)]
    pub skip_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskEntryItem {
    pub path: String,
    pub name: String,
    pub parent_path: String,
    pub size_bytes: u64,
    pub own_bytes: u64,
    pub is_dir: bool,
    pub file_count: u64,
    pub modified_at: i64,
    pub extension: Option<String>,
    pub percent_of_root: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskScanProgressEvent {
    pub scan_id: String,
    pub scanned_files: u64,
    pub scanned_dirs: u64,
    pub total_bytes: u64,
    pub current_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskScanResult {
    pub scan_id: String,
    pub root_path: String,
    pub total_bytes: u64,
    pub total_files: u64,
    pub total_dirs: u64,
    pub skipped_errors: u64,
    pub duration_ms: u64,
    pub cancelled: bool,
    pub direct_children: Vec<DiskEntryItem>,
    pub top_dirs: Vec<DiskEntryItem>,
    pub top_files: Vec<DiskEntryItem>,
}
