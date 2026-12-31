export interface SavedProject {
  path: string;
  name: string;
  lastOpened: number;
}

export interface AppConfig {
  recentProjects: SavedProject[];
  customJavaHome: string | null;
  customAndroidSdk: string | null;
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

export interface ProjectInfo {
  name: string;
  path: string;
  hasGradlew: boolean;
  gradleWrapperVersion: string | null;
  localSdkDir: string | null;
  modules: AndroidModule[];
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
