import { AnimatePresence, motion } from "motion/react";
import {
  Cog,
  Download,
  Layers,
  Package,
  PanelRightClose,
  Play,
  Smartphone,
  Trash2,
  Wrench,
  AlertTriangle,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { APPLE_EASE, SPRING_SNAPPY, SpringSwitch } from "./ui/MotionPrimitives";
import type { FlutterBuildRequest, FlutterExportMethod } from "../types";

export function FlutterTasksPanel() {
  const {
    currentProject,
    envStatus,
    gradleTasksPanelOpen,
    buildState,
    runningTaskName,
    cleanBuild,
    flutterFlavor,
    flutterExportMethod,
    flutterSplitPerAbi,
    setCleanBuild,
    setFlutterFlavor,
    setFlutterExportMethod,
    setFlutterSplitPerAbi,
    runFlutterAction,
    setGradleTasksPanelOpen,
    setEnvModalOpen,
  } = useAppStore();

  const fl = currentProject?.flutter;
  const isRunning = buildState === "running";
  const isMac = envStatus?.hostOs !== "windows" && envStatus?.hostOs !== "linux";
  const hasFlutterSdk = Boolean(envStatus?.flutterPath);

  const exportMethods: { value: FlutterExportMethod; label: string }[] = [
    { value: "development", label: "development（开发测试）" },
    { value: "ad-hoc", label: "ad-hoc（内测分发）" },
    { value: "app-store", label: "app-store（上架提审）" },
    { value: "enterprise", label: "enterprise（企业签）" },
  ];

  const renderTaskBtn = (
    action: FlutterBuildRequest["action"],
    title: string,
    subtitle: string,
    accent: "emerald" | "violet" | "sky" | "amber",
    disabledExtra = false,
  ) => {
    const active = isRunning && runningTaskName === action;
    const iconColor =
      accent === "emerald"
        ? "text-emerald-400"
        : accent === "violet"
          ? "text-violet-400"
          : accent === "sky"
            ? "text-sky-400"
            : "text-amber-400";

    return (
      <motion.button
        key={action}
        whileTap={{ scale: 0.98 }}
        transition={SPRING_SNAPPY}
        type="button"
        disabled={isRunning || !hasFlutterSdk || disabledExtra}
        onClick={() => void runFlutterAction(action)}
        className={`group flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
          active
            ? "border-emerald-400/50 bg-emerald-500/18 text-emerald-200"
            : "liquid-glass-subtle border-white/[0.08] text-slate-200 hover:border-white/20 hover:bg-white/[0.06]"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {active ? (
            <Cog className="h-4.5 w-4.5 shrink-0 animate-spin text-emerald-400" />
          ) : (
            <Package className={`h-4.5 w-4.5 shrink-0 ${iconColor}`} />
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{title}</div>
            <div className="font-mono-code truncate text-xs text-slate-500">{subtitle}</div>
          </div>
        </div>
        <Play className="h-3.5 w-3.5 shrink-0 text-emerald-400 opacity-80 transition group-hover:opacity-100 fill-current" />
      </motion.button>
    );
  };

  return (
    <AnimatePresence initial={false}>
      {gradleTasksPanelOpen &&
        currentProject &&
        currentProject.projectKind === "flutter" &&
        fl && (
          <motion.aside
            key="flutter-tasks-panel"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 356, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: APPLE_EASE }}
            className="liquid-glass flex h-full shrink-0 flex-col overflow-hidden border-l border-white/[0.07] select-none"
          >
            <div className="flex h-full w-[356px] flex-col">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Layers className="h-4.5 w-4.5 shrink-0 text-cyan-400" />
                  <span className="truncate text-sm font-semibold text-slate-100">
                    Flutter 双端打包
                  </span>
                  {fl.version && (
                    <span className="truncate rounded bg-cyan-500/15 px-2 py-0.5 font-mono-code text-xs text-cyan-300">
                      v{fl.version}
                    </span>
                  )}
                </div>
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  type="button"
                  onClick={() => setGradleTasksPanelOpen(false)}
                  title="收起面板"
                  className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                >
                  <PanelRightClose className="h-4 w-4" />
                </motion.button>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
                {!hasFlutterSdk && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 p-3 text-xs text-amber-200">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      未检测到 Flutter SDK
                    </div>
                    <button
                      type="button"
                      onClick={() => setEnvModalOpen(true)}
                      className="mt-1.5 rounded-md bg-amber-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      前往环境配置指定 Flutter 路径
                    </button>
                  </div>
                )}

                {/* Common Build Toggles */}
                <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#070b11]/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <SpringSwitch
                      checked={cleanBuild}
                      disabled={isRunning}
                      onChange={setCleanBuild}
                      label="先 flutter clean"
                    />
                    <SpringSwitch
                      checked={flutterSplitPerAbi}
                      disabled={isRunning}
                      onChange={setFlutterSplitPerAbi}
                      label="分 ABI"
                    />
                  </div>

                  {fl.flavors.length > 0 && (
                    <div>
                      <label className="mb-1 block text-xs text-slate-400">渠道 (Flavor)</label>
                      <select
                        value={flutterFlavor}
                        disabled={isRunning}
                        onChange={(e) => setFlutterFlavor(e.target.value)}
                        className="h-8.5 w-full rounded-lg border border-white/10 bg-[#101622] px-2.5 text-sm text-slate-200 outline-none focus:border-cyan-400"
                      >
                        <option value="" className="bg-[#0b1019]">
                          默认（不指定 Flavor）
                        </option>
                        {fl.flavors.map((f) => (
                          <option key={f} value={f} className="bg-[#0b1019]">
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {fl.hasIos && (
                    <div>
                      <label className="mb-1 block text-xs text-slate-400">iOS 导出方式</label>
                      <select
                        value={flutterExportMethod}
                        disabled={isRunning}
                        onChange={(e) =>
                          setFlutterExportMethod(e.target.value as FlutterExportMethod)
                        }
                        className="h-8.5 w-full rounded-lg border border-white/10 bg-[#101622] px-2.5 text-sm text-slate-200 outline-none focus:border-sky-400"
                      >
                        {exportMethods.map((m) => (
                          <option key={m.value} value={m.value} className="bg-[#0b1019]">
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Android Packaging */}
                {fl.hasAndroid && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 px-1 text-xs font-semibold text-emerald-400">
                      <Package className="h-4 w-4" />
                      Android 打包
                    </div>
                    {renderTaskBtn(
                      "apk_release",
                      "打 APK (Release)",
                      "flutter build apk --release",
                      "emerald",
                    )}
                    {renderTaskBtn(
                      "aab_release",
                      "打 AAB (Release)",
                      "flutter build appbundle --release",
                      "violet",
                    )}
                    {renderTaskBtn(
                      "apk_debug",
                      "打 APK (Debug)",
                      "flutter build apk --debug",
                      "emerald",
                    )}
                  </div>
                )}

                {/* iOS Packaging */}
                {fl.hasIos && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
                        <Smartphone className="h-4 w-4" />
                        iOS 打包（macOS）
                      </div>
                      {!isMac && <span className="text-xs text-amber-400">仅限 macOS</span>}
                    </div>
                    {renderTaskBtn(
                      "ipa",
                      `打 IPA (${flutterExportMethod})`,
                      `flutter build ipa --export-method ${flutterExportMethod}`,
                      "sky",
                      !isMac,
                    )}
                  </div>
                )}

                {/* Common Utilities */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 px-1 text-xs font-semibold text-amber-400">
                    <Wrench className="h-4 w-4" />
                    常用工具
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={isRunning || !hasFlutterSdk}
                      onClick={() => void runFlutterAction("pub_get")}
                      className="liquid-glass-subtle flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] py-2.5 text-xs font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-45"
                    >
                      <Download className="h-3.5 w-3.5 text-cyan-400" />
                      pub get
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      disabled={isRunning || !hasFlutterSdk}
                      onClick={() => void runFlutterAction("clean")}
                      className="liquid-glass-subtle flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] py-2.5 text-xs font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-45"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-slate-400" />
                      flutter clean
                    </motion.button>
                  </div>

                  {fl.iosMeta?.hasPodfile && isMac && (
                    <motion.button
                      whileTap={{ scale: 0.98 }}
                      type="button"
                      disabled={isRunning}
                      onClick={() => void runFlutterAction("pod_install")}
                      className="liquid-glass-subtle flex w-full items-center justify-between rounded-xl border border-white/[0.08] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/[0.06] disabled:opacity-45"
                    >
                      <span className="flex items-center gap-2">
                        <Download className="h-3.5 w-3.5 text-amber-400" />
                        ios/ pod install
                      </span>
                      <Play className="h-3 w-3 text-emerald-400 fill-current" />
                    </motion.button>
                  )}
                </div>
              </div>
            </div>
          </motion.aside>
        )}
    </AnimatePresence>
  );
}
