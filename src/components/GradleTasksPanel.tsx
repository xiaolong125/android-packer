import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow from "@number-flow/react";
import {
  ChevronRight,
  Cog,
  FolderCog,
  Package,
  Play,
  RefreshCw,
  Search,
  PanelRightClose,
  Loader2,
  AlertCircle,
  ChevronsDownUp,
  ChevronsUpDown,
  Wrench,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { APPLE_EASE, SPRING_SNAPPY, SpringSwitch } from "./ui/MotionPrimitives";
import type { GradleTaskGroup, GradleTaskItem } from "../types";

type TaskViewMode = "common" | "all";

const DEFAULT_EXPANDED_ALL = new Set(["build", "other", "android", "install"]);
const DEFAULT_EXPANDED_COMMON = new Set(["APK 打包", "AAB 打包", "常用构建与工具"]);

function isExcludedVariantTask(nameLower: string): boolean {
  return (
    nameLower.includes("test") ||
    nameLower.includes("classes") ||
    nameLower.includes("resources") ||
    nameLower.includes("prebundle") ||
    nameLower.includes("manifest") ||
    nameLower.includes("aar") ||
    nameLower.includes("jar") ||
    nameLower.includes("lint") ||
    nameLower.includes("metadata")
  );
}

function buildCommonTaskGroups(allGroups: GradleTaskGroup[]): GradleTaskGroup[] {
  const apkTasks: GradleTaskItem[] = [];
  const aabTasks: GradleTaskItem[] = [];
  const utilityTasks: GradleTaskItem[] = [];
  const seen = new Set<string>();

  const pushUnique = (list: GradleTaskItem[], task: GradleTaskItem) => {
    if (seen.has(task.fullTask)) return;
    seen.add(task.fullTask);
    list.push(task);
  };

  for (const group of allGroups) {
    const groupLower = group.name.toLowerCase();
    for (const task of group.tasks) {
      const lower = task.name.toLowerCase();

      // 1. APK packaging tasks (assembleRelease, assembleDebug, assemble<Flavor>Release/Debug)
      if (lower.startsWith("assemble") && lower !== "assemble" && !isExcludedVariantTask(lower)) {
        pushUnique(apkTasks, task);
        continue;
      }

      // 2. AAB packaging tasks (bundleRelease, bundleDebug, bundle<Flavor>Release/Debug)
      if (lower.startsWith("bundle") && lower !== "bundle" && !isExcludedVariantTask(lower)) {
        pushUnique(aabTasks, task);
        continue;
      }

      // 3. Common utility & publishing tasks
      const isCoreUtility =
        lower === "clean" ||
        lower === "build" ||
        lower === "assemble" ||
        lower === "bundle" ||
        lower === "signingreport" ||
        lower === "installdebug" ||
        lower === "installrelease" ||
        (lower.startsWith("install") && !lower.includes("test") && !lower.includes("uninstall"));

      const isThirdPartyReleaseTool =
        groupLower.includes("crashlytics") ||
        groupLower.includes("resguard") ||
        groupLower.includes("walle") ||
        groupLower.includes("jiagu") ||
        lower.startsWith("uploadcrashlytics") ||
        lower.startsWith("resguard");

      if (isCoreUtility || isThirdPartyReleaseTool) {
        pushUnique(utilityTasks, task);
      }
    }
  }

  // Sort Release variants before Debug variants for fast access
  const sortPackaging = (a: GradleTaskItem, b: GradleTaskItem) => {
    const score = (name: string) => {
      const l = name.toLowerCase();
      if (l === "assemblerelease" || l === "bundlerelease") return 0;
      if (l === "assembledebug" || l === "bundledebug") return 1;
      if (l.endsWith("release")) return 2;
      if (l.endsWith("debug")) return 3;
      return 4;
    };
    const diff = score(a.name) - score(b.name);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  };

  const sortUtility = (a: GradleTaskItem, b: GradleTaskItem) => {
    const order = ["clean", "signingreport", "installdebug", "installrelease", "build", "assemble", "bundle"];
    const idxA = order.indexOf(a.name.toLowerCase());
    const idxB = order.indexOf(b.name.toLowerCase());
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.name.localeCompare(b.name);
  };

  apkTasks.sort(sortPackaging);
  aabTasks.sort(sortPackaging);
  utilityTasks.sort(sortUtility);

  const result: GradleTaskGroup[] = [];
  if (apkTasks.length > 0) result.push({ name: "APK 打包", tasks: apkTasks });
  if (aabTasks.length > 0) result.push({ name: "AAB 打包", tasks: aabTasks });
  if (utilityTasks.length > 0) result.push({ name: "常用构建与工具", tasks: utilityTasks });
  return result;
}

export function GradleTasksPanel() {
  const {
    currentProject,
    selectedModule,
    cleanBuild,
    gradleTasksPanelOpen,
    gradleTasksCache,
    gradleTasksLoading,
    gradleTasksError,
    buildState,
    runningTaskName,
    setSelectedModule,
    setCleanBuild,
    fetchGradleTasks,
    runGradleTask,
    setGradleTasksPanelOpen,
  } = useAppStore();

  const [viewMode, setViewMode] = useState<TaskViewMode>("common");
  const [query, setQuery] = useState("");
  const [expandedAll, setExpandedAll] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED_ALL));
  const [expandedCommon, setExpandedCommon] = useState<Set<string>>(
    () => new Set(DEFAULT_EXPANDED_COMMON),
  );

  const cacheKey =
    currentProject && selectedModule ? `${currentProject.path}::${selectedModule}` : "";
  const allGroups = cacheKey ? gradleTasksCache[cacheKey] ?? null : null;

  useEffect(() => {
    if (!gradleTasksPanelOpen || !currentProject || !selectedModule || !currentProject.hasGradlew) {
      return;
    }
    if (!allGroups && !gradleTasksLoading && !gradleTasksError) {
      void fetchGradleTasks(false);
    }
  }, [
    gradleTasksPanelOpen,
    currentProject,
    selectedModule,
    allGroups,
    gradleTasksLoading,
    gradleTasksError,
    fetchGradleTasks,
  ]);

  const activeSourceGroups = useMemo(() => {
    if (!allGroups) return [];
    return viewMode === "common" ? buildCommonTaskGroups(allGroups) : allGroups;
  }, [allGroups, viewMode]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return activeSourceGroups;
    return activeSourceGroups
      .map((g) => {
        const groupMatch = g.name.toLowerCase().includes(q);
        const tasks = groupMatch
          ? g.tasks
          : g.tasks.filter(
              (t) =>
                t.name.toLowerCase().includes(q) ||
                (t.description && t.description.toLowerCase().includes(q)),
            );
        return { ...g, tasks };
      })
      .filter((g) => g.tasks.length > 0);
  }, [activeSourceGroups, query]);

  const totalTasksCount = useMemo(
    () => filteredGroups.reduce((acc, g) => acc + g.tasks.length, 0),
    [filteredGroups],
  );

  const expandedSet = viewMode === "common" ? expandedCommon : expandedAll;
  const setExpandedSet = viewMode === "common" ? setExpandedCommon : setExpandedAll;

  const toggleGroup = (name: string) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const expandAll = () => {
    setExpandedSet(new Set(activeSourceGroups.map((g) => g.name)));
  };

  const collapseAll = () => {
    setExpandedSet(new Set());
  };

  const isRunning = buildState === "running";
  const hasSearch = query.trim().length > 0;

  const renderGroupIcon = (groupName: string) => {
    if (groupName === "APK 打包") {
      return <Package className="h-4 w-4 shrink-0 text-emerald-400" />;
    }
    if (groupName === "AAB 打包") {
      return <Package className="h-4 w-4 shrink-0 text-violet-400" />;
    }
    if (groupName === "常用构建与工具") {
      return <Wrench className="h-4 w-4 shrink-0 text-amber-400" />;
    }
    return <FolderCog className="h-4 w-4 shrink-0 text-sky-400/90" />;
  };

  return (
    <AnimatePresence initial={false}>
      {gradleTasksPanelOpen &&
        currentProject &&
        currentProject.projectKind === "android" && (
        <motion.aside
          key="gradle-tasks-panel"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 356, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.28, ease: APPLE_EASE }}
          className="liquid-glass flex h-full shrink-0 flex-col overflow-hidden border-l border-white/[0.07] select-none"
        >
          <div className="flex h-full w-[356px] flex-col">
            {/* Panel Header */}
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <FolderCog className="h-4.5 w-4.5 shrink-0 text-sky-400" />
                <span className="truncate text-sm font-semibold text-slate-100">Gradle 任务</span>
                {currentProject.modules.length > 1 ? (
                  <select
                    value={selectedModule}
                    disabled={isRunning}
                    onChange={(e) => setSelectedModule(e.target.value)}
                    className="font-mono-code max-w-[100px] truncate rounded bg-white/[0.08] px-2 py-0.5 text-xs text-slate-200 outline-none focus:ring-1 focus:ring-sky-400"
                  >
                    {currentProject.modules.map((m) => (
                      <option key={m.name} value={m.name} className="bg-[#0b1019]">
                        {m.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="truncate rounded bg-white/[0.06] px-2 py-0.5 font-mono-code text-xs text-slate-300">
                    {selectedModule}
                  </span>
                )}
                {allGroups && (
                  <span className="tabular-nums text-xs text-slate-500">
                    <NumberFlow value={totalTasksCount} />
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {viewMode === "all" && (
                  <>
                    <motion.button
                      whileTap={{ scale: 0.92 }}
                      type="button"
                      onClick={expandAll}
                      disabled={!allGroups}
                      title="全部展开"
                      className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100 disabled:opacity-40"
                    >
                      <ChevronsUpDown className="h-4 w-4" />
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.92 }}
                      type="button"
                      onClick={collapseAll}
                      disabled={!allGroups}
                      title="全部收起"
                      className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100 disabled:opacity-40"
                    >
                      <ChevronsDownUp className="h-4 w-4" />
                    </motion.button>
                  </>
                )}
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  type="button"
                  onClick={() => fetchGradleTasks(true)}
                  disabled={gradleTasksLoading}
                  title="刷新 Gradle 任务列表"
                  className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-emerald-300 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${gradleTasksLoading ? "animate-spin text-emerald-400" : ""}`}
                  />
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  type="button"
                  onClick={() => setGradleTasksPanelOpen(false)}
                  title="收起 Gradle 任务栏"
                  className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
                >
                  <PanelRightClose className="h-4 w-4" />
                </motion.button>
              </div>
            </div>

            {/* Mode Switch (常用 / 全部) + 先 Clean Toggle */}
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2.5">
              <div className="relative flex h-8 items-center rounded-lg border border-white/10 bg-[#070b11]/90 p-0.5">
                {(
                  [
                    { id: "common", label: "常用打包" },
                    { id: "all", label: "全部任务" },
                  ] as const
                ).map((item) => {
                  const active = viewMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setViewMode(item.id)}
                      className={`relative z-10 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        active ? "text-white" : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="gradle-task-mode-pill"
                          transition={SPRING_SNAPPY}
                          className="liquid-pill-active absolute inset-0 -z-10 rounded-md"
                        />
                      )}
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div
                title="开启后点击任意 APK/AAB 打包任务会自动先执行 clean 再打包"
                className="flex items-center"
              >
                <SpringSwitch
                  checked={cleanBuild}
                  disabled={isRunning}
                  onChange={setCleanBuild}
                  label="先 Clean"
                />
              </div>
            </div>

            {/* Search Filter */}
            <div className="border-b border-white/[0.06] px-3 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    viewMode === "common"
                      ? "筛选常用任务（如 Release / Debug）"
                      : "搜索全部任务（如 signing / lint）"
                  }
                  className="h-8.5 w-full rounded-lg border border-white/[0.08] bg-[#070b11]/90 pr-3 pl-9 text-[13px] text-slate-200 placeholder-slate-500 outline-none transition focus:border-sky-400/60"
                />
              </div>
            </div>

            {/* Tasks Tree Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
              {gradleTasksLoading && !allGroups ? (
                <div className="flex h-48 flex-col items-center justify-center gap-2.5 px-4 text-center text-sm text-slate-400">
                  <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                  <div>正在读取 {selectedModule} 的 Gradle 任务...</div>
                  <div className="text-xs text-slate-500">首次加载可能需要数秒</div>
                </div>
              ) : gradleTasksError && !allGroups ? (
                <div className="m-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-300">
                  <div className="mb-1.5 flex items-center gap-2 font-medium">
                    <AlertCircle className="h-4.5 w-4.5 shrink-0" />
                    加载 Gradle 任务失败
                  </div>
                  <div className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all text-xs text-rose-200/80">
                    {gradleTasksError}
                  </div>
                  <button
                    type="button"
                    onClick={() => fetchGradleTasks(true)}
                    className="mt-3 rounded-lg bg-rose-500/20 px-3.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30"
                  >
                    重试加载
                  </button>
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center gap-2.5 px-4 text-center text-sm text-slate-500">
                  <span>{hasSearch ? "没有匹配的 Gradle 任务" : "当前分类下暂无任务"}</span>
                  {viewMode === "common" && allGroups && allGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setViewMode("all")}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                    >
                      切换到「全部任务」查看
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredGroups.map((group) => {
                    const isOpen = hasSearch || expandedSet.has(group.name);
                    return (
                      <div key={group.name}>
                        {/* Group Folder Row */}
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.name)}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-200 transition hover:bg-white/[0.05]"
                        >
                          <motion.span
                            animate={{ rotate: isOpen ? 90 : 0 }}
                            transition={{ duration: 0.18, ease: APPLE_EASE }}
                            className="inline-flex shrink-0 text-slate-500"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </motion.span>
                          {renderGroupIcon(group.name)}
                          <span className="truncate">{group.name}</span>
                          <span className="tabular-nums ml-auto text-xs text-slate-500">
                            {group.tasks.length}
                          </span>
                        </button>

                        {/* Group Tasks List */}
                        {isOpen && (
                          <ul className="mt-0.5 space-y-0.5 pl-4">
                            {group.tasks.map((task) => {
                              const isActiveTask = isRunning && runningTaskName === task.fullTask;
                              return (
                                <li key={task.fullTask}>
                                  <div
                                    role="button"
                                    tabIndex={0}
                                    onDoubleClick={() => {
                                      if (!isRunning) void runGradleTask(task.fullTask);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && !isRunning) {
                                        void runGradleTask(task.fullTask);
                                      }
                                    }}
                                    title={
                                      task.description
                                        ? `${task.fullTask}\n${task.description}\n（点击 ▶ 或双击执行）`
                                        : `${task.fullTask}（点击 ▶ 或双击执行）`
                                    }
                                    className={`group flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 transition ${
                                      isActiveTask
                                        ? "bg-emerald-500/18 text-emerald-300 ring-1 ring-emerald-400/35"
                                        : "text-slate-200 hover:bg-white/[0.06] hover:text-white"
                                    }`}
                                  >
                                    <Cog
                                      className={`h-4 w-4 shrink-0 ${
                                        isActiveTask
                                          ? "animate-spin text-emerald-400"
                                          : "text-slate-400 group-hover:text-emerald-400"
                                      }`}
                                    />
                                    <span className="font-mono-code min-w-0 flex-1 truncate text-[13px]">
                                      {task.name}
                                    </span>
                                    {viewMode === "common" &&
                                      (group.name === "APK 打包" || group.name === "AAB 打包") && (
                                        <span
                                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                            group.name === "AAB 打包"
                                              ? "bg-violet-500/15 text-violet-300"
                                              : "bg-emerald-500/15 text-emerald-300"
                                          }`}
                                        >
                                          {group.name === "AAB 打包" ? "AAB" : "APK"}
                                        </span>
                                      )}
                                    <motion.button
                                      whileTap={{ scale: 0.9 }}
                                      transition={SPRING_SNAPPY}
                                      type="button"
                                      disabled={isRunning}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void runGradleTask(task.fullTask);
                                      }}
                                      title={`运行 ${task.fullTask}`}
                                      aria-label={`运行 ${task.fullTask}`}
                                      className={`rounded-md p-1.5 text-emerald-400 transition hover:bg-emerald-500/20 disabled:opacity-30 ${
                                        viewMode === "common"
                                          ? "opacity-85 group-hover:opacity-100"
                                          : "opacity-0 group-hover:opacity-100"
                                      }`}
                                    >
                                      <Play className="h-3.5 w-3.5 fill-current" />
                                    </motion.button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
