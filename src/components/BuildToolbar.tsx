import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Play,
  Square,
  RefreshCw,
  SlidersHorizontal,
  PowerOff,
  FolderOpen,
  ChevronDown,
  ListTree,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { api } from "../services/tauri";
import { APPLE_EASE, SPRING_SNAPPY, SpringSwitch } from "./ui/MotionPrimitives";

export function BuildToolbar() {
  const {
    currentProject,
    noDaemon,
    extraArgs,
    customTasks,
    buildState,
    gradleTasksPanelOpen,
    setNoDaemon,
    setExtraArgs,
    setCustomTasks,
    runGradleTask,
    cancelBuild,
    setGradleTasksPanelOpen,
    openProject,
    stopDaemons,
    showToast,
  } = useAppStore();

  const [showAdvanced, setShowAdvanced] = useState(false);

  if (!currentProject) return null;

  const isRunning = buildState === "running";

  const handleOpenProjectDir = async () => {
    try {
      await api.revealInFolder(currentProject.path);
    } catch (err) {
      showToast("error", String(err));
    }
  };

  const handleRunCustomTask = () => {
    const trimmed = customTasks.trim();
    if (!trimmed) {
      showToast("error", "请先输入要执行的 Gradle 任务");
      return;
    }
    void runGradleTask(trimmed);
  };

  return (
    <div
      data-tauri-drag-region
      className="liquid-glass relative z-10 border-b border-white/[0.07] px-5 py-3"
    >
      {/* Single Sleek Native macOS-style Toolbar Row */}
      <div
        data-tauri-drag-region
        className="flex flex-wrap items-center justify-between gap-2.5"
      >
        <div data-tauri-drag-region className="flex min-w-0 items-center gap-3">
          <h2 className="truncate text-[17px] font-semibold tracking-tight text-slate-100">
            {currentProject.name}
          </h2>
          {currentProject.projectKind === "ios" ? (
            <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-300 ring-1 ring-sky-400/30">
              iOS · Xcode
            </span>
          ) : currentProject.projectKind === "flutter" ? (
            <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-300 ring-1 ring-cyan-400/30">
              Flutter{currentProject.flutter?.version ? ` · v${currentProject.flutter.version}` : ""}
            </span>
          ) : (
            <>
              {currentProject.gradleWrapperVersion && (
                <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-xs font-medium text-slate-300 ring-1 ring-white/[0.08]">
                  Gradle {currentProject.gradleWrapperVersion}
                </span>
              )}
              {!currentProject.hasGradlew && (
                <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300 ring-1 ring-rose-500/30">
                  缺少 gradlew
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1">
          <AnimatePresence>
            {isRunning && (
              <motion.button
                key="cancel-btn"
                type="button"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                transition={SPRING_SNAPPY}
                onClick={cancelBuild}
                className="mr-1.5 flex h-8.5 items-center gap-2 rounded-xl bg-gradient-to-b from-rose-500 to-rose-600 px-3.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_14px_-2px_rgba(244,63,94,0.5)] transition hover:brightness-110"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/80 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                </span>
                <Square className="h-3.5 w-3.5 fill-current" />
                中断构建
              </motion.button>
            )}
          </AnimatePresence>

          {/* Calm Borderless macOS Utility Action Group */}
          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={handleOpenProjectDir}
            title="在文件夹中打开项目"
            className="toolbar-ghost flex h-8.5 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-slate-300 hover:text-white"
          >
            <FolderOpen className="h-4 w-4" />
            项目目录
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={() => openProject(currentProject.path)}
            disabled={isRunning}
            title="重新扫描项目配置"
            className="toolbar-ghost flex h-8.5 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-slate-300 hover:text-white disabled:opacity-45"
          >
            <RefreshCw className="h-4 w-4" />
            重扫
          </motion.button>

          {currentProject.projectKind === "android" && (
            <motion.button
              whileTap={{ scale: 0.96 }}
              onClick={stopDaemons}
              disabled={isRunning}
              title="停止 Gradle Daemon 释放内存"
              className="toolbar-ghost flex h-8.5 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-slate-300 hover:text-rose-300 disabled:opacity-45"
            >
              <PowerOff className="h-4 w-4" />
              停 Daemon
            </motion.button>
          )}

          <span className="mx-1 h-4 w-px bg-white/10" aria-hidden="true" />

          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            title="配置附加构建参数"
            className={`flex h-8.5 items-center gap-1.5 rounded-lg px-2.5 text-[13px] transition ${
              showAdvanced || extraArgs.trim() || customTasks.trim() || noDaemon
                ? "border border-emerald-400/35 bg-emerald-500/12 text-emerald-300"
                : "toolbar-ghost text-slate-300 hover:text-white"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            参数
            <motion.span
              animate={{ rotate: showAdvanced ? 180 : 0 }}
              transition={{ duration: 0.25, ease: APPLE_EASE }}
              className="inline-flex"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </motion.span>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={() => setGradleTasksPanelOpen(!gradleTasksPanelOpen)}
            title="显示 / 隐藏右侧打包任务栏"
            className={`flex h-8.5 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium transition ${
              gradleTasksPanelOpen
                ? "border-sky-400/40 bg-sky-500/14 text-sky-300"
                : "toolbar-ghost text-slate-300 hover:text-white"
            }`}
          >
            <ListTree className="h-4 w-4" />
            {currentProject.projectKind === "ios"
              ? "iOS 打包"
              : currentProject.projectKind === "flutter"
                ? "Flutter 打包"
                : "Gradle 任务"}
          </motion.button>
        </div>
      </div>

      {/* Expandable Advanced Options */}
      <AnimatePresence initial={false}>
        {showAdvanced && (
          <motion.div
            key="advanced-drawer"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.26, ease: APPLE_EASE }}
            className="overflow-hidden"
          >
            <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl border border-white/[0.08] bg-[#080c13]/85 p-3.5 md:grid-cols-12">
              <div className={currentProject.projectKind === "android" ? "md:col-span-5" : "md:col-span-12"}>
                <label className="mb-1.5 block text-xs text-slate-400">
                  附加构建参数（如 `--stacktrace -Penv=prod` 或 `--dart-define=...`）
                </label>
                <input
                  type="text"
                  value={extraArgs}
                  disabled={isRunning}
                  onChange={(e) => setExtraArgs(e.target.value)}
                  placeholder="--stacktrace"
                  className="font-mono-code h-9 w-full rounded-lg border border-white/10 bg-[#101622] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none transition focus:border-emerald-400/70"
                />
              </div>

              {currentProject.projectKind === "android" && (
                <>
                  <div className="md:col-span-5">
                    <label className="mb-1.5 block text-xs text-slate-400">
                      手动输入 Gradle 命令并执行
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={customTasks}
                        disabled={isRunning}
                        onChange={(e) => setCustomTasks(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !isRunning) handleRunCustomTask();
                        }}
                        placeholder="例如 :app:assembleRelease"
                        className="font-mono-code h-9 flex-1 rounded-lg border border-white/10 bg-[#101622] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none transition focus:border-emerald-400/70"
                      />
                      <button
                        type="button"
                        disabled={isRunning || !customTasks.trim()}
                        onClick={handleRunCustomTask}
                        className="liquid-pill-active flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium text-white transition hover:brightness-110 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        运行
                      </button>
                    </div>
                  </div>
                  <div className="flex items-end md:col-span-2">
                    <div className="flex h-9 w-full items-center rounded-lg border border-white/[0.08] bg-[#101622] px-3">
                      <SpringSwitch
                        checked={noDaemon}
                        disabled={isRunning}
                        onChange={setNoDaemon}
                        label="--no-daemon"
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
