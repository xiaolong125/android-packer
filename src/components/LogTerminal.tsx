import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow, { NumberFlowGroup } from "@number-flow/react";
import {
  Search,
  Trash2,
  ArrowDownToLine,
  AlertCircle,
  Terminal,
  Loader2,
  CheckCircle2,
  XCircle,
  Ban,
  Play,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { APPLE_EASE, CopyMorphButton, SPRING_SNAPPY } from "./ui/MotionPrimitives";
import type { LogEntry } from "../types";

function isErrorOrWarnLine(entry: LogEntry): boolean {
  if (entry.stream === "stderr") return true;
  const line = entry.line;
  return (
    line.includes("FAILURE:") ||
    line.includes("BUILD FAILED") ||
    line.includes("Exception") ||
    line.startsWith("e: ") ||
    line.startsWith("w: ") ||
    /\b(ERROR|FAILED)\b/.test(line)
  );
}

function getLineClass(entry: LogEntry): string {
  const line = entry.line;
  if (entry.stream === "system") {
    return "text-sky-400 font-medium";
  }
  if (line.includes("BUILD SUCCESSFUL")) {
    return "text-emerald-400 font-semibold";
  }
  if (
    entry.stream === "stderr" ||
    line.includes("BUILD FAILED") ||
    line.includes("FAILURE:") ||
    line.startsWith("e: ") ||
    line.includes("What went wrong:")
  ) {
    return "text-rose-400";
  }
  if (line.startsWith("> Task ")) {
    return "text-amber-300/95 font-medium";
  }
  if (line.startsWith("w: ") || line.includes("WARNING:")) {
    return "text-amber-400/90";
  }
  return "text-slate-300";
}

export function LogTerminal() {
  const {
    currentProject,
    selectedModule,
    logs,
    buildState,
    buildStartedAt,
    lastDurationMs,
    currentTaskHint,
    clearLogs,
    runGradleTask,
    runIosAction,
    runFlutterAction,
    showToast,
  } = useAppStore();

  const [searchQuery, setSearchQuery] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (buildState !== "running" || !buildStartedAt) {
      setElapsedMs(lastDurationMs ?? 0);
      return;
    }
    setElapsedMs(Date.now() - buildStartedAt);
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - buildStartedAt);
    }, 300);
    return () => clearInterval(timer);
  }, [buildState, buildStartedAt, lastDurationMs]);

  const totalSec = Math.floor(elapsedMs / 1000);
  const elapsedMin = Math.floor(totalSec / 60);
  const elapsedSec = totalSec % 60;

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q && !errorsOnly) return logs;
    return logs.filter((entry) => {
      if (errorsOnly && !isErrorOrWarnLine(entry)) return false;
      if (q && !entry.line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, searchQuery, errorsOnly]);

  useEffect(() => {
    if (!autoScroll || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [filteredLogs.length, autoScroll]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (!nearBottom && autoScroll) {
      setAutoScroll(false);
    } else if (nearBottom && !autoScroll) {
      setAutoScroll(true);
    }
  };

  const handleCopyLogs = async () => {
    if (filteredLogs.length === 0) return;
    const text = filteredLogs.map((l) => l.line).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      showToast("success", `已复制 ${filteredLogs.length} 行日志`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("error", "复制日志失败");
    }
  };

  const renderStatusBadge = () => {
    switch (buildState) {
      case "running":
        return (
          <div className="flex items-center gap-2 text-sm text-emerald-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span className="font-medium">打包中</span>
            {currentTaskHint && (
              <span className="font-mono-code max-w-[340px] truncate rounded-md bg-emerald-500/12 px-2 py-0.5 text-xs text-emerald-300 ring-1 ring-emerald-500/20">
                {currentTaskHint}
              </span>
            )}
          </div>
        );
      case "success":
        return (
          <div className="flex items-center gap-1.5 text-sm font-medium text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            构建成功
          </div>
        );
      case "failed":
        return (
          <div className="flex items-center gap-1.5 text-sm font-medium text-rose-400">
            <XCircle className="h-4 w-4" />
            构建失败
          </div>
        );
      case "cancelled":
        return (
          <div className="flex items-center gap-1.5 text-sm font-medium text-amber-400">
            <Ban className="h-4 w-4" />
            已中断
          </div>
        );
      default:
        return (
          <div className="flex items-center gap-2 text-sm text-slate-300">
            <Terminal className="h-4 w-4 text-slate-400" />
            Gradle 构建日志
          </div>
        );
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#070b11]">
      {/* Terminal Toolbar */}
      <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0b1019]/90 px-4 py-2.5 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={buildState}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: APPLE_EASE }}
            >
              {renderStatusBadge()}
            </motion.div>
          </AnimatePresence>

          {(buildState === "running" || (lastDurationMs !== null && lastDurationMs > 0)) && (
            <span className="font-mono-code inline-flex items-center rounded-md bg-white/[0.05] px-2 py-0.5 text-xs text-slate-300 ring-1 ring-white/[0.06]">
              <NumberFlowGroup>
                <NumberFlow value={elapsedMin} format={{ minimumIntegerDigits: 2 }} />
                <span>:</span>
                <NumberFlow value={elapsedSec} format={{ minimumIntegerDigits: 2 }} />
              </NumberFlowGroup>
            </span>
          )}

          <span className="tabular-nums flex items-center gap-1 text-xs text-slate-400">
            <NumberFlow value={filteredLogs.length} />
            {filteredLogs.length !== logs.length && (
              <>
                <span>/</span>
                <NumberFlow value={logs.length} />
              </>
            )}
            <span>行</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative mr-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选日志..."
              className="h-8 w-44 rounded-lg border border-white/[0.08] bg-[#070b11] pr-3 pl-8.5 text-[13px] text-slate-200 placeholder-slate-500 outline-none transition-all duration-200 focus:w-56 focus:border-emerald-400/60"
            />
          </div>

          <button
            type="button"
            onClick={() => setErrorsOnly((v) => !v)}
            className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
              errorsOnly
                ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                : "toolbar-ghost text-slate-300 hover:text-white"
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            仅看错误
          </button>

          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
              autoScroll
                ? "border-emerald-400/35 bg-emerald-500/12 text-emerald-300"
                : "toolbar-ghost text-slate-300 hover:text-white"
            }`}
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
            滚底
          </button>

          <span className="mx-0.5 h-4 w-px bg-white/10" aria-hidden="true" />

          <CopyMorphButton
            copied={copied}
            onClick={handleCopyLogs}
            disabled={filteredLogs.length === 0}
            label="复制"
            copiedLabel="已复制"
            iconClassName="h-3.5 w-3.5"
            className="toolbar-ghost flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-300 hover:text-white disabled:opacity-35"
          />

          <button
            type="button"
            onClick={clearLogs}
            disabled={logs.length === 0}
            className="toolbar-ghost flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-300 hover:text-rose-300 disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>
        </div>

        {/* Subtle Magic UI live shimmer progress hairline while building */}
        <AnimatePresence>
          {buildState === "running" && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="shimmer-bar absolute right-0 bottom-0 left-0 h-[2px] bg-emerald-500/35"
            />
          )}
        </AnimatePresence>
      </div>

      {/* Log Output Area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="font-mono-code min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13.5px] leading-6 select-text"
      >
        {filteredLogs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center select-none">
            <div className="liquid-glass-subtle mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] text-slate-400">
              <Terminal className="h-6 w-6" />
            </div>
            <p className="text-[15px] font-medium text-slate-200">
              {logs.length === 0 ? "准备就绪，等待执行打包" : "没有匹配的日志行"}
            </p>
            <p className="mt-1.5 max-w-md text-xs text-slate-400">
              {logs.length === 0
                ? "在右侧任务面板中点击 ▶ 或双击任务，实时构建日志与产物将在此处呈现"
                : "尝试清空关键词或关闭「仅看错误」筛选"}
            </p>

            {logs.length === 0 && currentProject && buildState !== "running" && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {currentProject.projectKind === "ios" ? (
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.97 }}
                    transition={SPRING_SNAPPY}
                    type="button"
                    onClick={() => void runIosAction("export_ipa")}
                    className="liquid-pill-active flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    快速导出 .ipa
                  </motion.button>
                ) : currentProject.projectKind === "flutter" ? (
                  <>
                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                      transition={SPRING_SNAPPY}
                      type="button"
                      onClick={() => void runFlutterAction("apk_release")}
                      className="liquid-pill-active flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      快速打 Release APK
                    </motion.button>
                    {currentProject.flutter?.hasIos && (
                      <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.97 }}
                        transition={SPRING_SNAPPY}
                        type="button"
                        onClick={() => void runFlutterAction("ipa")}
                        className="liquid-glass-subtle flex items-center gap-2 rounded-xl border border-sky-400/35 px-4 py-2 text-sm font-medium text-sky-300 transition hover:bg-sky-500/15"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        快速打 iOS IPA
                      </motion.button>
                    )}
                  </>
                ) : (
                  <>
                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                      transition={SPRING_SNAPPY}
                      type="button"
                      onClick={() =>
                        void runGradleTask(`${selectedModule || ":app"}:assembleRelease`)
                      }
                      className="liquid-pill-active flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      快速打 Release APK
                    </motion.button>
                    <motion.button
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                      transition={SPRING_SNAPPY}
                      type="button"
                      onClick={() =>
                        void runGradleTask(`${selectedModule || ":app"}:bundleRelease`)
                      }
                      className="liquid-glass-subtle flex items-center gap-2 rounded-xl border border-violet-400/35 px-4 py-2 text-sm font-medium text-violet-300 transition hover:bg-violet-500/15"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      快速打 Release AAB
                    </motion.button>
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className={`whitespace-pre-wrap break-all ${getLineClass(entry)}`}
              >
                {entry.line || "\u00A0"}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
