import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow from "@number-flow/react";
import {
  ArrowLeft,
  ChevronRight,
  CornerLeftUp,
  File,
  FileArchive,
  FileCode2,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Loader2,
  Play,
  Search,
  Square,
  Trash2,
  Upload,
  AlertCircle,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { api } from "../services/tauri";
import { useDropZone } from "../hooks/useNativeDrop";
import {
  APPLE_EASE,
  CopyMorphButton,
  SPRING_SNAPPY,
  SpringSwitch,
} from "./ui/MotionPrimitives";
import type {
  DiskEntryItem,
  DiskQuickTarget,
  DiskScanProgressEvent,
  DiskScanResult,
} from "../types";

type ResultTab = "browse" | "top-dirs" | "top-files";
type DirSortMode = "total" | "own";

const MIN_SIZE_OPTIONS = [
  { label: "不限", bytes: 0 },
  { label: "≥ 10 MB", bytes: 10 * 1024 * 1024 },
  { label: "≥ 50 MB", bytes: 50 * 1024 * 1024 },
  { label: "≥ 100 MB", bytes: 100 * 1024 * 1024 },
  { label: "≥ 500 MB", bytes: 500 * 1024 * 1024 },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  if (gb < 1024) return `${gb.toFixed(2)} GB`;
  return `${(gb / 1024).toFixed(2)} TB`;
}

function formatRelativePath(fullPath: string, rootPath: string): string {
  if (fullPath === rootPath) return ".";
  const normalizedRoot = rootPath.replace(/[\\/]+$/, "");
  if (fullPath.startsWith(normalizedRoot)) {
    const rel = fullPath.slice(normalizedRoot.length).replace(/^[\\/]+/, "");
    return rel || ".";
  }
  return fullPath;
}

function formatDate(unixSecs: number): string {
  if (!unixSecs) return "";
  const d = new Date(unixSecs * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getFileIcon(item: DiskEntryItem) {
  if (item.isDir) {
    return <Folder className="h-4.5 w-4.5 shrink-0 text-amber-400" />;
  }
  const ext = item.extension?.toLowerCase() ?? "";
  if (["apk", "aab", "ipa", "zip", "tar", "gz", "dmg", "rar", "7z", "jar", "aar"].includes(ext)) {
    return <FileArchive className="h-4.5 w-4.5 shrink-0 text-emerald-400" />;
  }
  if (["kt", "java", "swift", "dart", "ts", "tsx", "rs", "json", "xml", "gradle"].includes(ext)) {
    return <FileCode2 className="h-4.5 w-4.5 shrink-0 text-sky-400" />;
  }
  return <File className="h-4.5 w-4.5 shrink-0 text-slate-400" />;
}

export function LargeFileFinderPage() {
  const {
    activeView,
    envModalOpen,
    currentProject,
    envStatus,
    setActiveView,
    showToast,
  } = useAppStore();

  const isActive = activeView === "large-files" && !envModalOpen;
  const isMac =
    envStatus?.hostOs === "macos" ||
    (typeof navigator !== "undefined" && navigator.userAgent.includes("Mac"));

  const [targetPath, setTargetPath] = useState(currentProject?.path ?? "");
  const [quickTargets, setQuickTargets] = useState<DiskQuickTarget[]>([]);
  const [minSizeBytes, setMinSizeBytes] = useState<number>(10 * 1024 * 1024);
  const [skipHidden, setSkipHidden] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<DiskScanProgressEvent | null>(null);
  const activeScanIdRef = useRef<string | null>(null);

  const [result, setResult] = useState<DiskScanResult | null>(null);
  const [resultTab, setResultTab] = useState<ResultTab>("browse");
  const [dirSortMode, setDirSortMode] = useState<DirSortMode>("total");
  const [searchQuery, setSearchQuery] = useState("");

  // Drill-down browsing state
  const [browsePath, setBrowsePath] = useState<string>("");
  const [browseItems, setBrowseItems] = useState<DiskEntryItem[]>([]);

  // Copy & trash confirm state
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [confirmTrashPath, setConfirmTrashPath] = useState<string | null>(null);
  const [trashingPath, setTrashingPath] = useState<string | null>(null);

  // Load quick targets once envStatus is known
  useEffect(() => {
    api
      .getDiskQuickTargets(envStatus?.androidSdk ?? null)
      .then((targets) => {
        setQuickTargets(targets);
        if (!targetPath && !currentProject && targets[0]) {
          setTargetPath(targets[0].path);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [envStatus?.androidSdk, currentProject, targetPath]);

  // Pre-fill currentProject path if user has not typed a custom path yet
  useEffect(() => {
    if (currentProject && !targetPath) {
      setTargetPath(currentProject.path);
    }
  }, [currentProject, targetPath]);

  // Listen to disk scan progress events
  useEffect(() => {
    const unlistenPromise = api.onDiskProgress((event) => {
      activeScanIdRef.current = event.scanId;
      setProgress(event);
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, []);

  const runScan = useCallback(
    async (overridePath?: string) => {
      const pathToScan = (overridePath ?? targetPath).trim();
      if (!pathToScan) {
        showToast("error", "请先选择或拖入要扫描的文件夹");
        return;
      }
      if (scanning) return;

      setTargetPath(pathToScan);
      setScanning(true);
      setProgress(null);
      setConfirmTrashPath(null);
      activeScanIdRef.current = null;

      try {
        const res = await api.startDiskScan({
          rootPath: pathToScan,
          minSizeBytes,
          maxResults: 150,
          skipHidden,
        });
        setResult(res);
        setBrowsePath(res.rootPath);
        setBrowseItems(res.directChildren);
        if (res.cancelled) {
          showToast("info", "已停止扫描，已展示当前已统计的部分结果");
        } else {
          showToast(
            "success",
            `扫描完成（${(res.durationMs / 1000).toFixed(2)}s），共统计 ${formatBytes(res.totalBytes)}`,
          );
        }
      } catch (err) {
        showToast("error", String(err));
      } finally {
        setScanning(false);
        activeScanIdRef.current = null;
      }
    },
    [targetPath, scanning, minSizeBytes, skipHidden, showToast],
  );

  const handleCancelScan = async () => {
    const id = activeScanIdRef.current;
    if (!id) return;
    try {
      await api.cancelDiskScan(id);
    } catch {
      // ignore
    }
  };

  const handlePickDir = async () => {
    const picked = await api.pickDirectory("选择要扫描大文件的文件夹");
    if (picked) {
      setTargetPath(picked);
      void runScan(picked);
    }
  };

  const handleDropDir = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      try {
        const info = await api.inspectDroppedPath(first);
        const dir = info.isDir ? info.path : info.parent;
        if (!dir) {
          showToast("error", "无法识别拖入的文件夹路径");
          return;
        }
        setTargetPath(dir);
        void runScan(dir);
      } catch (err) {
        showToast("error", String(err));
      }
    },
    [runScan, showToast],
  );

  const dropZone = useDropZone("disk-scan-root", handleDropDir, {
    enabled: isActive,
    priority: 20,
    fallback: true,
  });

  const handleDrillDown = async (dirPath: string) => {
    if (!result) return;
    try {
      const children = await api.getDiskChildren(result.scanId, dirPath);
      setBrowsePath(dirPath);
      setBrowseItems(children);
      setResultTab("browse");
      setConfirmTrashPath(null);
    } catch (err) {
      showToast("error", String(err));
    }
  };

  const handleCopyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopiedPath(path);
      showToast("success", "已复制路径");
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      showToast("error", "复制路径失败");
    }
  };

  const handleReveal = async (path: string) => {
    try {
      await api.revealInFolder(path);
    } catch (err) {
      showToast("error", String(err));
    }
  };

  const handleConfirmTrash = async (item: DiskEntryItem) => {
    setTrashingPath(item.path);
    try {
      await api.trashDiskItem(item.path);
      setBrowseItems((prev) => prev.filter((x) => x.path !== item.path));
      setResult((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          totalBytes: Math.max(0, prev.totalBytes - item.sizeBytes),
          directChildren: prev.directChildren.filter((x) => x.path !== item.path),
          topDirs: prev.topDirs.filter(
            (x) => x.path !== item.path && !x.path.startsWith(`${item.path}/`) && !x.path.startsWith(`${item.path}\\`),
          ),
          topFiles: prev.topFiles.filter(
            (x) => x.path !== item.path && !x.path.startsWith(`${item.path}/`) && !x.path.startsWith(`${item.path}\\`),
          ),
        };
      });
      setConfirmTrashPath(null);
      showToast(
        "success",
        `已移到${isMac ? "废纸篓" : "回收站"}：${item.name}（释放 ${formatBytes(item.sizeBytes)}）`,
      );
    } catch (err) {
      showToast("error", String(err));
    } finally {
      setTrashingPath(null);
    }
  };

  // Build breadcrumb trail from result.rootPath to browsePath
  const breadcrumbs = useMemo(() => {
    if (!result || !browsePath) return [];
    const rootClean = result.rootPath.replace(/[\\/]+$/, "");
    const sep = rootClean.includes("\\") ? "\\" : "/";
    const rootName = rootClean.split(/[\\/]+/).filter(Boolean).pop() || rootClean;

    const crumbs: { label: string; path: string }[] = [{ label: rootName, path: result.rootPath }];
    if (browsePath === result.rootPath) return crumbs;

    const rel = formatRelativePath(browsePath, result.rootPath);
    if (rel === ".") return crumbs;
    const parts = rel.split(/[\\/]+/).filter(Boolean);
    let acc = rootClean;
    for (const part of parts) {
      acc = `${acc}${sep}${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }, [result, browsePath]);

  const activeItems = useMemo(() => {
    if (!result) return [];
    const q = searchQuery.trim().toLowerCase();
    let list: DiskEntryItem[];
    if (resultTab === "browse") {
      list = browseItems;
    } else if (resultTab === "top-dirs") {
      list =
        dirSortMode === "own"
          ? [...result.topDirs].sort((a, b) => b.ownBytes - a.ownBytes)
          : result.topDirs;
    } else {
      list = result.topFiles;
    }

    if (!q) return list;
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.path.toLowerCase().includes(q) ||
        (item.extension && item.extension.toLowerCase().includes(q)),
    );
  }, [result, resultTab, browseItems, dirSortMode, searchQuery]);

  // Base denominator for the visual size bar in current list
  const maxBarBytes = useMemo(() => {
    if (activeItems.length === 0) return 1;
    if (resultTab === "top-dirs" && dirSortMode === "own") {
      return Math.max(1, activeItems[0].ownBytes);
    }
    return Math.max(1, activeItems[0].sizeBytes);
  }, [activeItems, resultTab, dirSortMode]);

  const currentBrowseTotal = useMemo(() => {
    if (resultTab !== "browse") return result?.totalBytes ?? 0;
    return browseItems.reduce((sum, x) => sum + x.sizeBytes, 0);
  }, [resultTab, browseItems, result]);

  return (
    <motion.div
      {...dropZone.dropZoneProps}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: APPLE_EASE }}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Page Header */}
      <header
        data-tauri-drag-region
        className="liquid-glass relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-6 py-3"
      >
        <div data-tauri-drag-region className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-slate-100">
              大文件查找
            </h2>
            <p className="text-xs text-slate-400">
              一键扫描工程缓存、SDK 或任意目录，快速定位占用磁盘的大文件夹与大文件
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {currentProject && (
            <button
              type="button"
              onClick={() => setActiveView("workspace")}
              className="toolbar-ghost flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-300 hover:text-slate-100"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>返回项目</span>
            </button>
          )}
        </div>
      </header>

      {/* Controls & Quick Targets */}
      <div className="border-b border-white/[0.07] bg-black/15 px-6 py-4">
        <div className="space-y-3">
          {/* Path Input + Scan CTA */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex min-w-[260px] flex-1 items-center">
              <FolderSearch className="pointer-events-none absolute left-3.5 h-4.5 w-4.5 text-slate-400" />
              <input
                type="text"
                value={targetPath}
                onChange={(e) => setTargetPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !scanning) void runScan();
                }}
                placeholder="输入、选择或直接拖入任意文件夹路径..."
                className="font-mono-code h-10 w-full rounded-xl border border-white/10 bg-[#0b0f16] pr-3 pl-10 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-sky-400"
              />
            </div>

            <button
              type="button"
              onClick={handlePickDir}
              disabled={scanning}
              className="flex h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-4 text-sm font-medium text-slate-200 transition hover:bg-white/[0.1] disabled:opacity-50"
            >
              <FolderOpen className="h-4 w-4 text-sky-400" />
              <span>选择目录</span>
            </button>

            {scanning ? (
              <motion.button
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SNAPPY}
                type="button"
                onClick={handleCancelScan}
                className="flex h-10 items-center gap-2 rounded-xl bg-gradient-to-b from-rose-500 to-rose-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>停止扫描</span>
              </motion.button>
            ) : (
              <motion.button
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SNAPPY}
                type="button"
                onClick={() => void runScan()}
                className="liquid-pill-active flex h-10 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition hover:brightness-110"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>开始扫描</span>
              </motion.button>
            )}
          </div>

          {/* Quick Targets Row */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-400">快速扫描：</span>
            {currentProject && (
              <button
                type="button"
                disabled={scanning}
                onClick={() => void runScan(currentProject.path)}
                title={currentProject.path}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
                  targetPath === currentProject.path
                    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
                    : "border-white/[0.08] bg-white/[0.04] text-slate-300 hover:border-emerald-400/35 hover:text-emerald-300"
                }`}
              >
                当前项目 ({currentProject.name})
              </button>
            )}
            {quickTargets.map((qt) => {
              const selected = targetPath === qt.path;
              return (
                <button
                  key={qt.id}
                  type="button"
                  disabled={scanning}
                  onClick={() => void runScan(qt.path)}
                  title={`${qt.description}\n${qt.path}`}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
                    selected
                      ? "border-sky-400/50 bg-sky-500/15 text-sky-300"
                      : "border-white/[0.08] bg-white/[0.04] text-slate-300 hover:border-sky-400/35 hover:text-sky-300"
                  }`}
                >
                  {qt.label}
                </button>
              );
            })}
          </div>

          {/* Filter Row: Min size threshold + Skip hidden */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-400">排行最小阈值：</span>
              <div className="flex rounded-lg border border-white/[0.08] bg-black/20 p-0.5">
                {MIN_SIZE_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    disabled={scanning}
                    onClick={() => setMinSizeBytes(opt.bytes)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      minSizeBytes === opt.bytes
                        ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <SpringSwitch
              checked={skipHidden}
              disabled={scanning}
              onChange={setSkipHidden}
              accent="emerald"
              label="跳过隐藏目录（如 .git / .gradle）"
            />
          </div>
        </div>
      </div>

      {/* Live Scanning Progress Bar */}
      <AnimatePresence>
        {scanning && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: APPLE_EASE }}
            className="overflow-hidden border-b border-sky-500/20 bg-sky-500/8 px-6 py-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-sky-300">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span className="font-medium">正在扫描...</span>
                {progress?.currentPath && (
                  <span className="font-mono-code truncate text-slate-400">
                    {progress.currentPath}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-4 tabular-nums text-slate-300">
                <span>
                  文件：<strong className="text-slate-100"><NumberFlow value={progress?.scannedFiles ?? 0} /></strong>
                </span>
                <span>
                  目录：<strong className="text-slate-100"><NumberFlow value={progress?.scannedDirs ?? 0} /></strong>
                </span>
                <span>
                  已统计：<strong className="text-sky-300">{formatBytes(progress?.totalBytes ?? 0)}</strong>
                </span>
              </div>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div className="shimmer-bar h-full w-full rounded-full bg-sky-400/50" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Results Area */}
      {!result ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="liquid-glass-subtle mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-sky-400/25 text-sky-400">
            <HardDrive className="h-8 w-8" />
          </div>
          <h3 className="text-base font-semibold text-slate-100">
            选择一个目录开始查找大文件夹与大文件
          </h3>
          <p className="mt-2 max-w-md text-sm text-slate-400">
            点击上方「快速扫描」标签（如 Gradle 缓存、Xcode DerivedData 或当前项目），
            或直接将任意文件夹拖入此页面即可立即分析磁盘占用。
          </p>
          <div className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
            <Upload className="h-3.5 w-3.5" />
            <span>支持拖入任意文件夹 · 扫描过程可随时中断</span>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Summary + View Switcher + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-6 py-3">
            {/* View Tabs */}
            <div className="flex items-center gap-3">
              <div className="flex rounded-xl border border-white/[0.08] bg-black/20 p-1">
                {(
                  [
                    { id: "browse", label: "目录钻取" },
                    { id: "top-dirs", label: `最大文件夹 (${result.topDirs.length})` },
                    { id: "top-files", label: `最大文件 (${result.topFiles.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setResultTab(t.id);
                      setConfirmTrashPath(null);
                    }}
                    className={`relative rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                      resultTab === t.id ? "text-sky-200" : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {resultTab === t.id && (
                      <motion.span
                        layoutId="disk-result-tab-pill"
                        transition={SPRING_SNAPPY}
                        className="pointer-events-none absolute inset-0 rounded-lg bg-sky-500/20 ring-1 ring-sky-400/35"
                      />
                    )}
                    <span className="relative z-10">{t.label}</span>
                  </button>
                ))}
              </div>

              {resultTab === "top-dirs" && (
                <div className="flex rounded-lg border border-white/[0.08] bg-black/20 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDirSortMode("total")}
                    className={`rounded-md px-2.5 py-1 transition ${
                      dirSortMode === "total"
                        ? "bg-white/10 font-medium text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    按总占用
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirSortMode("own")}
                    title="仅按该目录直接包含的文件体积排序，快速锁定真正存放大文件的叶子目录"
                    className={`rounded-md px-2.5 py-1 transition ${
                      dirSortMode === "own"
                        ? "bg-white/10 font-medium text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    按目录自身文件
                  </button>
                </div>
              )}
            </div>

            {/* Stats & Filter Search */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-3 text-xs tabular-nums text-slate-400">
                <span>
                  总占用 <strong className="text-sm text-sky-300">{formatBytes(result.totalBytes)}</strong>
                </span>
                <span>
                  <NumberFlow value={result.totalFiles} /> 文件
                </span>
                <span>
                  <NumberFlow value={result.totalDirs} /> 目录
                </span>
                <span>{(result.durationMs / 1000).toFixed(2)}s</span>
                {result.skippedErrors > 0 && (
                  <span
                    title="部分受系统保护的目录因无读取权限已被自动跳过"
                    className="flex items-center gap-1 text-amber-400"
                  >
                    <AlertCircle className="h-3.5 w-3.5" />
                    跳过 {result.skippedErrors} 项无权限
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="筛选名称 / 扩展名..."
                  className="h-8 w-44 rounded-lg border border-white/10 bg-[#0b0f16] pr-2.5 pl-8 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-sky-400"
                />
              </div>
            </div>
          </div>

          {/* Breadcrumb Bar (only in browse tab) */}
          {resultTab === "browse" && (
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.05] bg-white/[0.02] px-6 py-2 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {breadcrumbs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDrillDown(breadcrumbs[breadcrumbs.length - 2].path)}
                    title="返回上一级"
                    className="mr-1.5 flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.05] px-2 py-1 text-slate-200 transition hover:bg-white/10"
                  >
                    <CornerLeftUp className="h-3.5 w-3.5" />
                    <span>上一级</span>
                  </button>
                )}
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <div key={crumb.path} className="flex items-center gap-1">
                      {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-500" />}
                      <button
                        type="button"
                        disabled={isLast}
                        onClick={() => handleDrillDown(crumb.path)}
                        className={`max-w-[200px] truncate rounded px-1.5 py-0.5 transition ${
                          isLast
                            ? "font-semibold text-slate-100"
                            : "text-slate-400 hover:bg-white/[0.07] hover:text-sky-300"
                        }`}
                      >
                        {crumb.label}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex shrink-0 items-center gap-2 text-slate-400">
                <span className="tabular-nums">
                  当前层总计 <strong className="text-slate-200">{formatBytes(currentBrowseTotal)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleReveal(browsePath)}
                  className="toolbar-ghost flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-300 hover:text-sky-300"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>打开此目录</span>
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Item List */}
          <div className="flex-1 overflow-y-auto px-6 py-3">
            {activeItems.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-400">
                {searchQuery.trim()
                  ? `未找到匹配 "${searchQuery.trim()}" 的文件或文件夹`
                  : "当前阈值下没有符合条件的大文件或文件夹，可尝试降低上方最小阈值"}
              </div>
            ) : (
              <div className="space-y-1.5">
                {activeItems.map((item, idx) => {
                  const displayBytes =
                    resultTab === "top-dirs" && dirSortMode === "own"
                      ? item.ownBytes
                      : item.sizeBytes;
                  const barPct = Math.max(
                    1.5,
                    Math.min(100, (displayBytes / maxBarBytes) * 100),
                  );
                  const sharePct =
                    resultTab === "browse" && currentBrowseTotal > 0
                      ? (item.sizeBytes / currentBrowseTotal) * 100
                      : item.percentOfRoot;
                  const confirming = confirmTrashPath === item.path;
                  const trashing = trashingPath === item.path;

                  return (
                    <div
                      key={item.path}
                      className="group relative flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-2.5 transition hover:border-white/[0.14] hover:bg-white/[0.055]"
                    >
                      {/* Rank number for ranked tabs */}
                      {resultTab !== "browse" && (
                        <span className="w-6 shrink-0 text-right font-mono-code text-xs text-slate-500">
                          {idx + 1}
                        </span>
                      )}

                      {/* Icon + Name + Subpath + Size Bar */}
                      <div
                        role={item.isDir ? "button" : undefined}
                        tabIndex={item.isDir ? 0 : undefined}
                        onClick={() => {
                          if (item.isDir) void handleDrillDown(item.path);
                        }}
                        onKeyDown={(e) => {
                          if (item.isDir && (e.key === "Enter" || e.key === " ")) {
                            void handleDrillDown(item.path);
                          }
                        }}
                        className={`flex min-w-0 flex-1 items-center gap-3 ${
                          item.isDir ? "cursor-pointer" : ""
                        }`}
                      >
                        {getFileIcon(item)}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`truncate text-sm font-medium ${
                                item.isDir
                                  ? "text-slate-100 group-hover:text-sky-300"
                                  : "text-slate-100"
                              }`}
                            >
                              {item.name}
                            </span>

                            {item.isDir ? (
                              <span className="shrink-0 rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] tabular-nums text-slate-400">
                                {item.fileCount.toLocaleString()} 个文件
                              </span>
                            ) : (
                              item.extension && (
                                <span className="shrink-0 rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium uppercase text-slate-400">
                                  .{item.extension}
                                </span>
                              )
                            )}

                            {item.isDir && resultTab === "top-dirs" && item.ownBytes > 0 && (
                              <span className="hidden shrink-0 text-[11px] text-slate-400 lg:inline">
                                目录直属：{formatBytes(item.ownBytes)}
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex items-center gap-3">
                            {/* Relative Path / Date */}
                            <span
                              title={item.path}
                              className="font-mono-code min-w-0 flex-1 truncate text-xs text-slate-500"
                            >
                              {resultTab === "browse"
                                ? item.modifiedAt
                                  ? `修改于 ${formatDate(item.modifiedAt)}`
                                  : item.path
                                : formatRelativePath(item.path, result.rootPath)}
                            </span>
                          </div>

                          {/* Proportional Size Bar */}
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              style={{ width: `${barPct}%` }}
                              className={`h-full rounded-full transition-all duration-300 ${
                                item.isDir
                                  ? "bg-gradient-to-r from-amber-400/80 to-orange-400/85"
                                  : "bg-gradient-to-r from-sky-400/85 to-emerald-400/85"
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Size & Percentage */}
                      <div className="w-24 shrink-0 text-right tabular-nums">
                        <div className="text-sm font-semibold text-slate-100">
                          {formatBytes(displayBytes)}
                        </div>
                        <div className="text-xs text-slate-400">
                          {sharePct < 0.1 && sharePct > 0 ? "<0.1%" : `${sharePct.toFixed(1)}%`}
                        </div>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex shrink-0 items-center gap-1">
                        {confirming ? (
                          <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1">
                            <button
                              type="button"
                              disabled={trashing}
                              onClick={() => void handleConfirmTrash(item)}
                              className="flex items-center gap-1 text-xs font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50"
                            >
                              {trashing && <Loader2 className="h-3 w-3 animate-spin" />}
                              确认移到{isMac ? "废纸篓" : "回收站"}
                            </button>
                            <button
                              type="button"
                              disabled={trashing}
                              onClick={() => setConfirmTrashPath(null)}
                              className="text-xs text-slate-400 hover:text-slate-200"
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleReveal(item.path)}
                              title={isMac ? "在 Finder 中定位" : "在资源管理器中定位"}
                              className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-400/40 hover:bg-sky-500/15 hover:text-sky-300"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              <span>定位</span>
                            </button>

                            <CopyMorphButton
                              copied={copiedPath === item.path}
                              onClick={() => void handleCopyPath(item.path)}
                              title="复制完整路径"
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                            />

                            <button
                              type="button"
                              onClick={() => setConfirmTrashPath(item.path)}
                              title={`移到${isMac ? "废纸篓" : "回收站"}`}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Drag-over overlay for LargeFileFinderPage */}
      <AnimatePresence>
        {dropZone.isOver && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: APPLE_EASE }}
            className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-slate-950/70 backdrop-blur-md"
          >
            <div className="liquid-glass flex flex-col items-center rounded-2xl border-2 border-dashed border-sky-400/80 px-10 py-8 text-center">
              <HardDrive className="mb-3 h-10 w-10 text-sky-400" />
              <div className="text-base font-semibold text-sky-300">
                松开鼠标立即扫描该文件夹
              </div>
              <div className="mt-1 text-xs text-slate-300">
                将快速统计大文件夹与大文件占用排行
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
