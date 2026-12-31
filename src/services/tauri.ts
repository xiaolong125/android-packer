import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppConfig,
  BuildFinishedEvent,
  BuildLogEvent,
  BuildRequest,
  DiskEntryItem,
  DiskQuickTarget,
  DiskScanProgressEvent,
  DiskScanRequest,
  DiskScanResult,
  DroppedPathInfo,
  EnvStatus,
  FlutterBuildRequest,
  GradleTaskGroup,
  IosBuildRequest,
  IosSigningIdentity,
  JksGenerateRequest,
  JksInfoResult,
  JksInspectRequest,
  ProjectInfo,
  ProjectSigningConfig,
  ToolchainProgressEvent,
} from "../types";

export const api = {
  getAppConfig: () => invoke<AppConfig>("get_app_config"),

  inspectDroppedPath: (path: string) =>
    invoke<DroppedPathInfo>("inspect_dropped_path", { path }),

  getProjectSigningConfigs: (projectPath: string, moduleRelativePath: string) =>
    invoke<ProjectSigningConfig[]>("get_project_signing_configs", {
      projectPath,
      moduleRelativePath,
    }),

  openAndroidProject: (path: string) =>
    invoke<ProjectInfo>("open_android_project", { path }),

  listIosSigningIdentities: () =>
    invoke<IosSigningIdentity[]>("list_ios_signing_identities"),

  removeRecentProject: (path: string) =>
    invoke<AppConfig>("remove_recent_project", { path }),

  reorderRecentProjects: (paths: string[]) =>
    invoke<AppConfig>("reorder_recent_projects", { paths }),

  syncModuleVariants: (projectPath: string, moduleName: string) =>
    invoke<string[]>("sync_module_variants", { projectPath, moduleName }),

  listGradleTasks: (projectPath: string, moduleName: string) =>
    invoke<GradleTaskGroup[]>("list_gradle_tasks", { projectPath, moduleName }),

  checkEnvironment: (projectPath?: string | null) =>
    invoke<EnvStatus>("check_environment", { projectPath: projectPath ?? null }),

  saveEnvConfig: (
    customJavaHome: string | null,
    customAndroidSdk: string | null,
    customFlutterSdk: string | null,
    projectPath?: string | null,
  ) =>
    invoke<[AppConfig, EnvStatus]>("save_env_config", {
      customJavaHome,
      customAndroidSdk,
      customFlutterSdk,
      projectPath: projectPath ?? null,
    }),

  installPortableJdk: (majorVersion: number, projectPath?: string | null) =>
    invoke<[AppConfig, EnvStatus]>("install_portable_jdk", {
      majorVersion,
      projectPath: projectPath ?? null,
    }),

  installCmdlineTools: (projectPath?: string | null) =>
    invoke<[AppConfig, EnvStatus]>("install_cmdline_tools", {
      projectPath: projectPath ?? null,
    }),

  startBuild: (request: BuildRequest) =>
    invoke<string>("start_build", { request }),

  startIosBuild: (request: IosBuildRequest) =>
    invoke<string>("start_ios_build", { request }),

  startFlutterBuild: (request: FlutterBuildRequest) =>
    invoke<string>("start_flutter_build", { request }),

  cancelBuild: (buildId: string) =>
    invoke<void>("cancel_build", { buildId }),

  stopGradleDaemons: (projectPath: string) =>
    invoke<string>("stop_gradle_daemons", { projectPath }),

  revealInFolder: (path: string) =>
    invoke<void>("reveal_in_folder", { path }),

  generateJks: (request: JksGenerateRequest) =>
    invoke<JksInfoResult>("generate_jks", { request }),

  inspectJks: (request: JksInspectRequest) =>
    invoke<JksInfoResult>("inspect_jks", { request }),

  getDiskQuickTargets: (androidSdk?: string | null) =>
    invoke<DiskQuickTarget[]>("get_disk_quick_targets", { androidSdk: androidSdk ?? null }),

  startDiskScan: (request: DiskScanRequest) =>
    invoke<DiskScanResult>("start_disk_scan", { request }),

  cancelDiskScan: (scanId: string) =>
    invoke<boolean>("cancel_disk_scan", { scanId }),

  getDiskChildren: (scanId: string, dirPath: string) =>
    invoke<DiskEntryItem[]>("get_disk_children", { scanId, dirPath }),

  trashDiskItem: (path: string) =>
    invoke<void>("trash_disk_item", { path }),

  pickDirectory: async (title: string): Promise<string | null> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },

  pickJksFile: async (title: string): Promise<string | null> => {
    const selected = await open({
      directory: false,
      multiple: false,
      title,
      filters: [{ name: "Android Keystore", extensions: ["jks", "keystore", "p12"] }],
    });
    return typeof selected === "string" ? selected : null;
  },

  pickJksSavePath: async (defaultPath?: string): Promise<string | null> => {
    const selected = await save({
      title: "选择 JKS 证书保存位置",
      defaultPath: defaultPath || "release-key.jks",
      filters: [{ name: "Java KeyStore", extensions: ["jks", "keystore"] }],
    });
    return selected ?? null;
  },

  onBuildLog: (handler: (event: BuildLogEvent) => void): Promise<UnlistenFn> =>
    listen<BuildLogEvent>("build:log", (e) => handler(e.payload)),

  onBuildFinished: (handler: (event: BuildFinishedEvent) => void): Promise<UnlistenFn> =>
    listen<BuildFinishedEvent>("build:finished", (e) => handler(e.payload)),

  onToolchainProgress: (handler: (event: ToolchainProgressEvent) => void): Promise<UnlistenFn> =>
    listen<ToolchainProgressEvent>("toolchain:progress", (e) => handler(e.payload)),

  onDiskProgress: (handler: (event: DiskScanProgressEvent) => void): Promise<UnlistenFn> =>
    listen<DiskScanProgressEvent>("disk:progress", (e) => handler(e.payload)),
};
