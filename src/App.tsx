import { useCallback, useEffect } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { FolderPlus, HardDrive, KeyRound, Package, Upload, X } from "lucide-react";
import { Sidebar } from "./components/Sidebar";
import { BuildToolbar } from "./components/BuildToolbar";
import { LogTerminal } from "./components/LogTerminal";
import { ArtifactPanel } from "./components/ArtifactPanel";
import { GradleTasksPanel } from "./components/GradleTasksPanel";
import { IosTasksPanel } from "./components/IosTasksPanel";
import { FlutterTasksPanel } from "./components/FlutterTasksPanel";
import { EnvSettingsModal } from "./components/EnvSettingsModal";
import { KeystorePage } from "./components/KeystorePage";
import { LargeFileFinderPage } from "./components/LargeFileFinderPage";
import { useAppStore } from "./store/useAppStore";
import { api } from "./services/tauri";
import { useDropZone, useNativeDropListener } from "./hooks/useNativeDrop";
import { APPLE_EASE, SPRING_GENTLE, SPRING_SNAPPY } from "./components/ui/MotionPrimitives";
import type { BuildLogEvent } from "./types";

export default function App() {
  const {
    currentProject,
    envModalOpen,
    activeView,
    toast,
    initialize,
    appendLogs,
    handleBuildFinished,
    importProjectViaDialog,
    openProject,
    setActiveView,
    showToast,
    clearToast,
  } = useAppStore();

  useNativeDropListener();

  const handleDropProject = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      try {
        const info = await api.inspectDroppedPath(first);
        if (info.isDir) {
          await openProject(info.path);
        } else if (info.parent) {
          await openProject(info.parent);
        } else {
          showToast("error", "请拖入 Android 项目根目录文件夹");
        }
      } catch (err) {
        showToast("error", String(err));
      }
    },
    [openProject, showToast],
  );

  const projectDrop = useDropZone("main-project-drop", handleDropProject, {
    enabled: !envModalOpen && activeView === "workspace",
    priority: 0,
    fallback: true,
  });

  useEffect(() => {
    initialize();

    let logBuffer: BuildLogEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushLogs = () => {
      flushTimer = null;
      if (logBuffer.length === 0) return;
      const batch = logBuffer;
      logBuffer = [];
      appendLogs(batch);
    };

    const unlistenPromises = [
      api.onBuildLog((event) => {
        logBuffer.push(event);
        if (!flushTimer) {
          flushTimer = setTimeout(flushLogs, 40);
        }
      }),
      api.onBuildFinished((event) => {
        flushLogs();
        handleBuildFinished(event);
      }),
    ];

    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      unlistenPromises.forEach((p) => p.then((unlisten) => unlisten()));
    };
  }, [initialize, appendLogs, handleBuildFinished]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        {...projectDrop.dropZoneProps}
        className="relative flex h-screen w-screen overflow-hidden bg-[#070b11] text-slate-100"
      >
        <Sidebar />

        <main className="relative flex min-w-0 flex-1 flex-col">
          {activeView === "keystore" ? (
            <KeystorePage />
          ) : activeView === "large-files" ? (
            <LargeFileFinderPage />
          ) : currentProject ? (
            <>
              <BuildToolbar />
              <div className="flex min-h-0 flex-1 overflow-hidden">
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                  <LogTerminal />
                  <ArtifactPanel />
                </div>
                <GradleTasksPanel />
                <IosTasksPanel />
                <FlutterTasksPanel />
              </div>
            </>
          ) : (
            <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 text-center">
              {/* React Bits-inspired calm low-speed ambient background */}
              <div className="ambient-aurora pointer-events-none absolute inset-0" />
              <div className="ambient-dot-grid pointer-events-none absolute inset-0" />

              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.55, ease: APPLE_EASE }}
                className="liquid-glass relative mb-5 flex h-18 w-18 items-center justify-center rounded-2xl border border-emerald-400/30 text-emerald-300"
              >
                <Package className="h-9 w-9" />
              </motion.div>

              <motion.h2
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.08, ease: APPLE_EASE }}
                className="relative bg-gradient-to-b from-white to-slate-300 bg-clip-text text-2xl font-semibold tracking-tight text-transparent"
              >
                无需打开 IDE，直接打包 Android / iOS / Flutter
              </motion.h2>

              <motion.p
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.16, ease: APPLE_EASE }}
                className="relative mt-3 max-w-lg text-sm leading-relaxed text-slate-400"
              >
                导入或直接拖入本地 Android、iOS（Swift/OC）或 Flutter 工程目录，即可一键打包
                APK / AAB / IPA、实时查看与中断构建日志、快速定位输出包，并内置 JKS 证书与大文件查找工具。
              </motion.p>

              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.24, ease: APPLE_EASE }}
                className="relative mt-7 flex flex-wrap items-center justify-center gap-3.5"
              >
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={importProjectViaDialog}
                  className="liquid-pill-active flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:brightness-110"
                >
                  <FolderPlus className="h-4.5 w-4.5" />
                  导入项目
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => setActiveView("keystore")}
                  className="liquid-glass-subtle flex items-center gap-2 rounded-xl border border-white/12 px-5 py-3 text-sm font-medium text-slate-200 transition hover:border-amber-400/40 hover:bg-amber-500/10 hover:text-amber-200"
                >
                  <KeyRound className="h-4.5 w-4.5 text-amber-400" />
                  生成 / 查看 JKS
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => setActiveView("large-files")}
                  className="liquid-glass-subtle flex items-center gap-2 rounded-xl border border-white/12 px-5 py-3 text-sm font-medium text-slate-200 transition hover:border-sky-400/40 hover:bg-sky-500/10 hover:text-sky-200"
                >
                  <HardDrive className="h-4.5 w-4.5 text-sky-400" />
                  大文件查找
                </motion.button>
              </motion.div>

              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.6, delay: 0.36, ease: APPLE_EASE }}
                className="relative mt-5 flex items-center gap-2 text-xs text-slate-500"
              >
                <Upload className="h-4 w-4" />
                <span>支持直接将项目文件夹拖入此窗口</span>
              </motion.div>
            </div>
          )}

          {/* Full-window drag-and-drop overlay */}
          <AnimatePresence>
            {projectDrop.isOver && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: APPLE_EASE }}
                className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 backdrop-blur-md"
              >
                <motion.div
                  initial={{ scale: 0.92, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.95, opacity: 0 }}
                  transition={SPRING_GENTLE}
                  className="liquid-glass flex flex-col items-center rounded-2xl border-2 border-dashed border-emerald-400/80 px-12 py-9 text-center"
                >
                  <Upload className="mb-3 h-10 w-10 text-emerald-400" />
                  <div className="text-base font-semibold text-emerald-300">
                    松开鼠标导入 Android 项目
                  </div>
                  <div className="mt-1 text-xs text-slate-300">
                    支持拖入项目根目录文件夹（或项目内任意文件）
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Liquid Glass Spring Toast Banner */}
          <AnimatePresence>
            {toast && (
              <motion.div
                key={toast.text}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.97 }}
                transition={SPRING_SNAPPY}
                className="liquid-glass pointer-events-auto fixed right-5 bottom-5 z-50 flex max-w-md items-center gap-3 rounded-xl border border-white/12 px-4 py-3 text-sm"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    toast.type === "success"
                      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                      : toast.type === "error"
                        ? "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]"
                        : "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]"
                  }`}
                />
                <span className="text-slate-100">{toast.text}</span>
                <button
                  onClick={clearToast}
                  className="ml-1 text-slate-400 transition hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <EnvSettingsModal />
      </div>
    </MotionConfig>
  );
}
