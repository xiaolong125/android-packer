import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow from "@number-flow/react";
import {
  X,
  FolderSearch,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Upload,
  Download,
  Loader2,
  PackagePlus,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { api } from "../services/tauri";
import { useDropZone } from "../hooks/useNativeDrop";
import { APPLE_EASE, SPRING_GENTLE } from "./ui/MotionPrimitives";
import type { ToolchainProgressEvent } from "../types";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function EnvSettingsModal() {
  const {
    envModalOpen,
    setEnvModalOpen,
    config,
    envStatus,
    envLoading,
    currentProject,
    refreshEnv,
    saveEnv,
    applyInstalledEnv,
    showToast,
  } = useAppStore();

  const [javaInput, setJavaInput] = useState("");
  const [sdkInput, setSdkInput] = useState("");
  const [flutterInput, setFlutterInput] = useState("");
  const [jdkMajor, setJdkMajor] = useState<number>(17);
  const [installingTarget, setInstallingTarget] = useState<"jdk" | "cmdline-tools" | null>(null);
  const [progress, setProgress] = useState<ToolchainProgressEvent | null>(null);

  useEffect(() => {
    if (envModalOpen) {
      setJavaInput(config.customJavaHome ?? "");
      setSdkInput(config.customAndroidSdk ?? "");
      setFlutterInput(config.customFlutterSdk ?? "");
    }
  }, [envModalOpen, config.customJavaHome, config.customAndroidSdk, config.customFlutterSdk]);

  useEffect(() => {
    if (!envModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !installingTarget) setEnvModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [envModalOpen, installingTarget, setEnvModalOpen]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    api
      .onToolchainProgress((ev) => {
        setProgress(ev);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleInstallJdk = async () => {
    if (installingTarget) return;
    setInstallingTarget("jdk");
    setProgress({
      target: "jdk",
      stage: "resolving",
      message: `正在准备下载 Temurin JDK ${jdkMajor} LTS...`,
      downloadedBytes: 0,
      totalBytes: null,
      percent: null,
    });
    try {
      const [cfg, env] = await api.installPortableJdk(jdkMajor, currentProject?.path ?? null);
      applyInstalledEnv(cfg, env);
      setJavaInput(cfg.customJavaHome ?? "");
      showToast("success", `便携 JDK ${jdkMajor} 下载并配置完成！`);
    } catch (err) {
      showToast("error", String(err));
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleInstallCmdlineTools = async () => {
    if (installingTarget) return;
    setInstallingTarget("cmdline-tools");
    setProgress({
      target: "cmdline-tools",
      stage: "resolving",
      message: "正在获取最新 Android Command-line Tools...",
      downloadedBytes: 0,
      totalBytes: null,
      percent: null,
    });
    try {
      const [cfg, env] = await api.installCmdlineTools(currentProject?.path ?? null);
      applyInstalledEnv(cfg, env);
      setSdkInput(cfg.customAndroidSdk ?? "");
      showToast("success", "Android Command-line Tools 下载并配置完成！");
    } catch (err) {
      showToast("error", String(err));
    } finally {
      setInstallingTarget(null);
    }
  };

  const handleDropJava = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      const info = await api.inspectDroppedPath(first);
      const target = info.isDir ? info.path : info.parent ?? info.path;
      setJavaInput(target);
      showToast("info", `已拖入 JDK 路径：${target}`);
    },
    [showToast],
  );

  const handleDropSdk = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      const info = await api.inspectDroppedPath(first);
      const target = info.isDir ? info.path : info.parent ?? info.path;
      setSdkInput(target);
      showToast("info", `已拖入 Android SDK 路径：${target}`);
    },
    [showToast],
  );

  const javaDrop = useDropZone("env-java", handleDropJava, {
    enabled: envModalOpen,
    priority: 20,
  });

  const handleDropFlutter = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      const info = await api.inspectDroppedPath(first);
      const target = info.isDir ? info.path : info.parent ?? info.path;
      setFlutterInput(target);
      showToast("info", `已拖入 Flutter SDK 路径：${target}`);
    },
    [showToast],
  );

  const sdkDrop = useDropZone("env-sdk", handleDropSdk, {
    enabled: envModalOpen,
    priority: 20,
  });

  const flutterDrop = useDropZone("env-flutter", handleDropFlutter, {
    enabled: envModalOpen,
    priority: 20,
  });

  const pickJavaDir = async () => {
    const dir = await api.pickDirectory("选择 JDK 根目录（包含 bin/java）");
    if (dir) setJavaInput(dir);
  };

  const pickSdkDir = async () => {
    const dir = await api.pickDirectory("选择 Android SDK 根目录");
    if (dir) setSdkInput(dir);
  };

  const pickFlutterDir = async () => {
    const dir = await api.pickDirectory("选择 Flutter SDK 根目录（包含 bin/flutter）");
    if (dir) setFlutterInput(dir);
  };

  return (
    <AnimatePresence>
      {envModalOpen && (
        <motion.div
          key="env-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: APPLE_EASE }}
          onClick={() => {
            if (!installingTarget) setEnvModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
        >
          <motion.div
            key="env-modal-card"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={SPRING_GENTLE}
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 text-sm"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <Cpu className="h-5 w-5 text-emerald-400" />
                <h3 className="text-base font-semibold text-slate-100">本机打包环境配置</h3>
              </div>
              <button
                onClick={() => setEnvModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

        {/* Body */}
        <div className="space-y-5 overflow-y-auto p-5">
          {/* Current Effective Status */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-[#0b0f16] p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">当前生效 JDK</span>
                {envStatus?.javaHome ? (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {envStatus.javaVersion}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    未找到
                  </span>
                )}
              </div>
              <div className="font-mono-code break-all text-[11px] text-slate-400">
                {envStatus?.javaHome ?? "未检测到本机 JDK，可下方一键下载便携 JDK"}
              </div>
              {envStatus?.javaSource ? (
                <div className="mt-1 text-[10px] text-slate-500">
                  来源：{envStatus.javaSource}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(installingTarget)}
                  onClick={handleInstallJdk}
                  className="mt-2.5 flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  一键下载便携 JDK {jdkMajor}
                </button>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#0b0f16] p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">当前生效 Android SDK</span>
                {envStatus?.androidSdk ? (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    就绪
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    未找到
                  </span>
                )}
              </div>
              <div className="font-mono-code break-all text-[11px] text-slate-400">
                {envStatus?.androidSdk ?? "未检测到本机 SDK，可一键下载 Command-line Tools"}
              </div>
              {envStatus?.androidSdkSource ? (
                <div className="mt-1 text-[10px] text-slate-500">
                  来源：{envStatus.androidSdkSource}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(installingTarget)}
                  onClick={handleInstallCmdlineTools}
                  className="mt-2.5 flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  一键下载 Command-line Tools
                </button>
              )}
            </div>

            {/* Flutter SDK status */}
            <div className="rounded-lg border border-slate-800 bg-[#0b0f16] p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Flutter SDK</span>
                {envStatus?.flutterPath ? (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {envStatus.flutterVersion ? `v${envStatus.flutterVersion}` : "就绪"}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">未检测到（打包 Flutter 时需要）</span>
                )}
              </div>
              <div className="font-mono-code break-all text-[11px] text-slate-400">
                {envStatus?.flutterPath ?? "可在下方手动指定或拖入 Flutter SDK 目录"}
              </div>
              {envStatus?.flutterSource && (
                <div className="mt-1 text-[10px] text-slate-500">
                  来源：{envStatus.flutterSource}
                </div>
              )}
            </div>

            {/* Xcode / CocoaPods status */}
            <div className="rounded-lg border border-slate-800 bg-[#0b0f16] p-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">iOS 工具链（Xcode / Pod）</span>
                {envStatus?.xcodeVersion ? (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {envStatus.xcodeVersion}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    {envStatus?.hostOs === "macos" ? "未检测到 Xcode" : "仅支持 macOS"}
                  </span>
                )}
              </div>
              <div className="font-mono-code break-all text-[11px] text-slate-400">
                {envStatus?.podPath
                  ? `CocoaPods: ${envStatus.podPath}`
                  : envStatus?.hostOs === "macos"
                    ? "未检测到 CocoaPods（纯 SPM 项目无需安装）"
                    : "Windows 下支持打包 Android 与 Flutter Android"}
              </div>
            </div>
          </div>

          {/* Portable Toolchain One-Click Installer */}
          <div className="rounded-xl border border-slate-800 bg-[#0b0f16]/90 p-3.5">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <PackagePlus className="h-4 w-4 text-emerald-400" />
              <span>一键下载便携工具链（免装 Android Studio / 不污染系统环境变量）</span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {/* Portable JDK card */}
              <div className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800/90 bg-[#101620] p-3">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    便携 OpenJDK（Eclipse Temurin）
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    官方 LTS 发行版，内置 <code className="text-slate-300">keytool</code>，解压即用。
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={jdkMajor}
                    disabled={Boolean(installingTarget)}
                    onChange={(e) => setJdkMajor(Number(e.target.value))}
                    className="h-8 rounded-md border border-slate-700 bg-[#0b0f16] px-2 text-xs text-slate-200 outline-none focus:border-emerald-500 disabled:opacity-50"
                  >
                    <option value={17}>JDK 17 LTS (推荐)</option>
                    <option value={21}>JDK 21 LTS</option>
                  </select>
                  <button
                    type="button"
                    disabled={Boolean(installingTarget)}
                    onClick={handleInstallJdk}
                    className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-emerald-600/90 px-3 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {installingTarget === "jdk" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {installingTarget === "jdk" ? "安装中..." : "一键下载 JDK"}
                  </button>
                </div>
              </div>

              {/* Android Command-line Tools card */}
              <div className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800/90 bg-[#101620] p-3">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    Android Command-line Tools
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    Google 官方命令行工具，自动部署 <code className="text-slate-300">cmdline-tools/latest</code> 并接受协议。
                  </div>
                </div>
                <button
                  type="button"
                  disabled={Boolean(installingTarget)}
                  onClick={handleInstallCmdlineTools}
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {installingTarget === "cmdline-tools" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {installingTarget === "cmdline-tools"
                    ? "安装中..."
                    : "一键下载 Command-line Tools"}
                </button>
              </div>
            </div>

            {/* Live Download / Extract Progress Bar */}
            {progress && (installingTarget || progress.stage === "done" || progress.stage === "error") && (
              <div className="mt-3 rounded-lg border border-slate-800 bg-[#101620] px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span
                    className={
                      progress.stage === "error"
                        ? "text-rose-400"
                        : progress.stage === "done"
                          ? "text-emerald-400"
                          : "text-slate-200"
                    }
                  >
                    {progress.message}
                  </span>
                  <span className="font-mono-code inline-flex shrink-0 items-center gap-1 text-slate-400">
                    {progress.stage === "downloading" && progress.totalBytes ? (
                      <>
                        <span>
                          {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes)}
                        </span>
                        <span>(</span>
                        <NumberFlow value={Math.round(progress.percent ?? 0)} suffix="%" />
                        <span>)</span>
                      </>
                    ) : progress.stage === "downloading" && progress.downloadedBytes > 0 ? (
                      formatBytes(progress.downloadedBytes)
                    ) : progress.stage === "done" ? (
                      <NumberFlow value={100} suffix="%" />
                    ) : (
                      ""
                    )}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      progress.stage === "error"
                        ? "bg-rose-500"
                        : progress.stage === "done"
                          ? "bg-emerald-500"
                          : progress.percent === null
                            ? "shimmer-bar w-1/2 animate-pulse bg-emerald-500"
                            : "shimmer-bar bg-emerald-500"
                    }`}
                    style={
                      progress.percent !== null && progress.stage !== "error"
                        ? { width: `${Math.max(4, Math.min(100, progress.percent))}%` }
                        : progress.stage === "done" || progress.stage === "error"
                          ? { width: "100%" }
                          : undefined
                    }
                  />
                </div>
              </div>
            )}
          </div>

          {/* Detected JDK quick picker */}
          {envStatus && envStatus.detectedJdks.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-medium text-slate-300">
                已探测到的本机 JDK（点击快速选用）
              </div>
              <div className="space-y-1.5">
                {envStatus.detectedJdks.map((jdk) => {
                  const isSelected = javaInput === jdk.path;
                  return (
                    <button
                      key={jdk.path}
                      type="button"
                      onClick={() => setJavaInput(jdk.path)}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
                        isSelected
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : "border-slate-800 bg-[#0b0f16] hover:border-slate-700"
                      }`}
                    >
                      <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                          <span>JDK {jdk.version}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                            {jdk.source}
                          </span>
                        </div>
                        <div className="font-mono-code mt-0.5 truncate text-[11px] text-slate-500">
                          {jdk.path}
                        </div>
                      </div>
                      {isSelected && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Custom Overrides */}
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <div
              {...javaDrop.dropZoneProps}
              className={`rounded-lg border p-2.5 transition ${
                javaDrop.isOver
                  ? "border-emerald-400 bg-emerald-500/12 ring-2 ring-emerald-500/30"
                  : javaDrop.isDragging
                    ? "border-dashed border-slate-600 bg-slate-900/60"
                    : "border-transparent p-0"
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">
                  自定义 JAVA_HOME（留空则自动探测）
                </label>
                <span className="flex items-center gap-1 text-[10px] text-slate-500">
                  <Upload className="h-3 w-3" />
                  支持直接拖入文件夹
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={javaInput}
                  onChange={(e) => setJavaInput(e.target.value)}
                  placeholder="选择或拖入 JDK 根目录（含 bin/java）"
                  className="font-mono-code h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={pickJavaDir}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  浏览
                </button>
                {javaInput && (
                  <button
                    type="button"
                    onClick={() => setJavaInput("")}
                    className="h-9 rounded-lg border border-slate-800 px-2.5 text-xs text-slate-400 hover:text-slate-200"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            <div
              {...sdkDrop.dropZoneProps}
              className={`rounded-lg border p-2.5 transition ${
                sdkDrop.isOver
                  ? "border-emerald-400 bg-emerald-500/12 ring-2 ring-emerald-500/30"
                  : sdkDrop.isDragging
                    ? "border-dashed border-slate-600 bg-slate-900/60"
                    : "border-transparent p-0"
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">
                  自定义 Android SDK 路径（留空则读取 local.properties 或默认路径）
                </label>
                <span className="flex items-center gap-1 text-[10px] text-slate-500">
                  <Upload className="h-3 w-3" />
                  支持直接拖入文件夹
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={sdkInput}
                  onChange={(e) => setSdkInput(e.target.value)}
                  placeholder="选择或拖入 Android SDK 根目录"
                  className="font-mono-code h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={pickSdkDir}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  浏览
                </button>
                {sdkInput && (
                  <button
                    type="button"
                    onClick={() => setSdkInput("")}
                    className="h-9 rounded-lg border border-slate-800 px-2.5 text-xs text-slate-400 hover:text-slate-200"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            <div
              {...flutterDrop.dropZoneProps}
              className={`rounded-lg border p-2.5 transition ${
                flutterDrop.isOver
                  ? "border-cyan-400 bg-cyan-500/12 ring-2 ring-cyan-500/30"
                  : flutterDrop.isDragging
                    ? "border-dashed border-slate-600 bg-slate-900/60"
                    : "border-transparent p-0"
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">
                  自定义 Flutter SDK 路径（留空则自动探测）
                </label>
                <span className="flex items-center gap-1 text-[10px] text-slate-500">
                  <Upload className="h-3 w-3" />
                  支持直接拖入文件夹
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={flutterInput}
                  onChange={(e) => setFlutterInput(e.target.value)}
                  placeholder="选择或拖入 Flutter SDK 根目录（含 bin/flutter）"
                  className="font-mono-code h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-cyan-500"
                />
                <button
                  type="button"
                  onClick={pickFlutterDir}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  浏览
                </button>
                {flutterInput && (
                  <button
                    type="button"
                    onClick={() => setFlutterInput("")}
                    className="h-9 rounded-lg border border-slate-800 px-2.5 text-xs text-slate-400 hover:text-slate-200"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-[#0d121b] px-5 py-3">
          <button
            type="button"
            disabled={envLoading}
            onClick={() => refreshEnv()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${envLoading ? "animate-spin" : ""}`} />
            重新探测
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEnvModalOpen(false)}
              className="rounded-lg border border-slate-700 px-4 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="button"
              disabled={envLoading}
              onClick={() =>
                saveEnv(javaInput || null, sdkInput || null, flutterInput || null)
              }
              className="liquid-pill-active rounded-lg px-4 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-50"
            >
              保存并应用
            </button>
          </div>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
