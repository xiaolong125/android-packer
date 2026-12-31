export type ProjectKind = "android" | "ios" | "flutter";

export interface SavedProject {
  path: string;
  name: string;
  lastOpened: number;
  kind?: ProjectKind | string;
}

export interface AppConfig {
  recentProjects: SavedProject[];
  customJavaHome: string | null;
  customAndroidSdk: string | null;
  customFlutterSdk: string | null;
}

export interface DetectedJdk {
  path: string;
  version: string;
  source: string;
}

export interface EnvStatus {
  javaHome: string | null;
  javaVersion: string | null;
  javaSource: string | null;
  keytoolPath: string | null;
  androidSdk: string | null;
  androidSdkSource: string | null;
  detectedJdks: DetectedJdk[];
  flutterPath: string | null;
  flutterVersion: string | null;
  flutterSource: string | null;
  xcodeVersion: string | null;
  podPath: string | null;
  hostOs: "macos" | "windows" | "linux" | string;
}

export interface FlavorInfo {
  name: string;
  dimension: string;
}

export interface AndroidModule {
  name: string;
  relativePath: string;
  buildTypes: string[];
  flavorDimensions: string[];
  flavors: FlavorInfo[];
  variants: string[];
  source: string;
}

export interface IosProjectMeta {
  workspacePath: string | null;
  xcodeprojPath: string | null;
  hasPodfile: boolean;
  podfileDir: string | null;
  schemes: string[];
  configurations: string[];
  detectedTeamId: string | null;
  bundleId: string | null;
}

export interface FlutterProjectMeta {
  packageName: string;
  version: string | null;
  hasAndroid: boolean;
  hasIos: boolean;
  flavors: string[];
  iosMeta: IosProjectMeta | null;
}

export interface ProjectInfo {
  name: string;
  path: string;
  projectKind: ProjectKind | string;
  hasGradlew: boolean;
  gradleWrapperVersion: string | null;
  localSdkDir: string | null;
  modules: AndroidModule[];
  ios: IosProjectMeta | null;
  flutter: FlutterProjectMeta | null;
}

export type BuildFormat = "apk" | "aab" | "both";

export interface BuildRequest {
  projectPath: string;
  module: string;
  moduleRelativePath: string;
  variant: string;
  format: BuildFormat;
  clean: boolean;
  noDaemon: boolean;
  extraArgs: string;
  customTasks: string | null;
}

export interface BuildLogEvent {
  buildId: string;
  line: string;
  stream: "stdout" | "stderr" | "system";
  timestamp: number;
}

export interface BuildArtifact {
  fileName: string;
  filePath: string;
  format: "apk" | "aab" | string;
  sizeBytes: number;
  modifiedAt: number;
  versionName: string | null;
  versionCode: number | null;
  variantName: string | null;
}

export interface BuildFinishedEvent {
  buildId: string;
  status: "success" | "failed" | "cancelled";
  exitCode: number | null;
  durationMs: number;
  artifacts: BuildArtifact[];
  errorMessage: string | null;
}

export interface JksGenerateRequest {
  outputPath: string;
  storePassword: string;
  keyAlias: string;
  keyPassword: string;
  validityYears: number;
  keyAlg: string;
  keySize: number;
  storeType: "JKS" | "PKCS12";
  cn: string;
  ou: string;
  o: string;
  l: string;
  st: string;
  c: string;
  overwrite: boolean;
}

export interface JksInspectRequest {
  filePath: string;
  storePassword: string;
  keyAlias: string | null;
}

export interface JksInfoResult {
  filePath: string;
  keyAlias: string;
  storeType: string;
  sha1: string | null;
  sha256: string | null;
  md5: string | null;
  keyHash: string | null;
  owner: string | null;
  validFrom: string | null;
  validUntil: string | null;
  rawOutput: string;
}

export interface LogEntry {
  id: number;
  line: string;
  stream: "stdout" | "stderr" | "system";
  timestamp: number;
}

export interface DroppedPathInfo {
  path: string;
  exists: boolean;
  isDir: boolean;
  isFile: boolean;
  parent: string | null;
  fileName: string | null;
}

export interface ProjectSigningConfig {
  name: string;
  source: string;
  storeFile: string | null;
  storePassword: string | null;
  keyAlias: string | null;
  keyPassword: string | null;
}

export interface ToolchainProgressEvent {
  target: "jdk" | "cmdline-tools" | string;
  stage: "resolving" | "downloading" | "extracting" | "configuring" | "done" | "error" | string;
  message: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface GradleTaskItem {
  name: string;
  fullTask: string;
  description: string | null;
}

export interface GradleTaskGroup {
  name: string;
  tasks: GradleTaskItem[];
}

export interface IosSigningIdentity {
  hash: string;
  name: string;
  teamId: string | null;
  kind: "development" | "distribution" | "other" | string;
}

export type IosExportMethod = "development" | "ad-hoc" | "app-store-connect" | "enterprise";

export interface IosBuildRequest {
  projectPath: string;
  action: "export_ipa" | "archive" | "clean" | "pod_install";
  workspacePath: string | null;
  xcodeprojPath: string | null;
  scheme: string;
  configuration: string;
  exportMethod: IosExportMethod;
  teamId: string | null;
  cleanFirst: boolean;
  extraArgs: string;
}

export type FlutterExportMethod = "development" | "ad-hoc" | "app-store" | "enterprise";

export interface FlutterBuildRequest {
  projectPath: string;
  action: "apk_release" | "apk_debug" | "aab_release" | "ipa" | "clean" | "pub_get" | "pod_install";
  flavor: string | null;
  exportMethod: FlutterExportMethod | null;
  splitPerAbi: boolean;
  cleanFirst: boolean;
  extraArgs: string;
}

export type ActiveView = "workspace" | "keystore" | "large-files";

export interface DiskQuickTarget {
  id: string;
  label: string;
  path: string;
  description: string;
}

export interface DiskScanRequest {
  rootPath: string;
  minSizeBytes: number;
  maxResults: number;
  skipHidden: boolean;
}

export interface DiskEntryItem {
  path: string;
  name: string;
  parentPath: string;
  sizeBytes: number;
  ownBytes: number;
  isDir: boolean;
  fileCount: number;
  modifiedAt: number;
  extension: string | null;
  percentOfRoot: number;
}

export interface DiskScanProgressEvent {
  scanId: string;
  scannedFiles: number;
  scannedDirs: number;
  totalBytes: number;
  currentPath: string;
}

export interface DiskScanResult {
  scanId: string;
  rootPath: string;
  totalBytes: number;
  totalFiles: number;
  totalDirs: number;
  skippedErrors: number;
  durationMs: number;
  cancelled: boolean;
  directChildren: DiskEntryItem[];
  topDirs: DiskEntryItem[];
  topFiles: DiskEntryItem[];
}
