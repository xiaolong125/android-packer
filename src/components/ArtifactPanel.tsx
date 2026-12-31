import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow from "@number-flow/react";
import { FolderOpen, PackageCheck } from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { api } from "../services/tauri";
import { APPLE_EASE, CopyMorphButton, SPRING_SNAPPY } from "./ui/MotionPrimitives";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function ArtifactPanel() {
  const { artifacts, lastDurationMs, showToast } = useAppStore();
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const visible = artifacts.length > 0;

  const handleReveal = async (filePath: string) => {
    try {
      await api.revealInFolder(filePath);
    } catch (err) {
      showToast("error", String(err));
    }
  };

  const handleCopyPath = async (filePath: string) => {
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(filePath);
      showToast("success", "已复制产物路径");
      setTimeout(() => setCopiedPath(null), 1600);
    } catch {
      showToast("error", "复制路径失败");
    }
  };

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          key="artifact-panel"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.34, ease: APPLE_EASE }}
          className="liquid-glass shrink-0 overflow-hidden border-t border-white/[0.08]"
        >
          <div className="max-h-64 overflow-y-auto px-5 py-3.5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                <PackageCheck className="h-4.5 w-4.5" />
                <span className="inline-flex items-center gap-1">
                  本次打包产物 (
                  <NumberFlow value={artifacts.length} />
                  )
                </span>
              </div>
              {lastDurationMs !== null && (
                <span className="font-mono-code inline-flex items-center gap-1 text-xs text-slate-400">
                  <span>总耗时</span>
                  <NumberFlow
                    value={Number((lastDurationMs / 1000).toFixed(1))}
                    format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                    suffix="s"
                  />
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {artifacts.map((art, index) => {
                const fmt = art.format.toLowerCase();
                const badgeClass =
                  fmt === "aab"
                    ? "bg-violet-500/15 text-violet-300 ring-1 ring-violet-400/35"
                    : fmt === "ipa"
                      ? "bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/35"
                      : fmt === "xcarchive"
                        ? "bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-400/35"
                        : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/35";
                return (
                  <motion.div
                    key={art.filePath}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.28,
                      delay: Math.min(index * 0.05, 0.25),
                      ease: APPLE_EASE,
                    }}
                    className="liquid-glass-subtle flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] px-4 py-3 transition hover:border-white/15"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-bold uppercase ${badgeClass}`}
                      >
                        {art.format}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-100">
                            {art.fileName}
                          </span>
                          {art.versionName && (
                            <span className="rounded-md bg-white/[0.07] px-2 py-0.5 text-xs text-slate-300">
                              v{art.versionName}
                              {art.versionCode !== null ? ` (${art.versionCode})` : ""}
                            </span>
                          )}
                          <span className="tabular-nums text-xs text-slate-300">
                            {formatFileSize(art.sizeBytes)}
                          </span>
                          <span className="tabular-nums text-xs text-slate-500">
                            {formatTime(art.modifiedAt)}
                          </span>
                        </div>
                        <div className="font-mono-code mt-0.5 truncate text-xs text-slate-500">
                          {art.filePath}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <CopyMorphButton
                        copied={copiedPath === art.filePath}
                        onClick={() => handleCopyPath(art.filePath)}
                        title="复制文件路径"
                        className="flex h-8.5 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 text-xs text-slate-300 transition hover:bg-white/10 hover:text-slate-100"
                      />
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        transition={SPRING_SNAPPY}
                        type="button"
                        onClick={() => handleReveal(art.filePath)}
                        className="liquid-pill-active flex h-8.5 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium text-white transition hover:brightness-110"
                      >
                        <FolderOpen className="h-4 w-4" />
                        在文件夹中显示
                      </motion.button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
