import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AnimatePresence, motion } from "motion/react";
import NumberFlow from "@number-flow/react";
import {
  FolderPlus,
  FolderGit2,
  KeyRound,
  Settings2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Package,
  GripVertical,
  Sun,
  Moon,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { SPRING_SNAPPY } from "./ui/MotionPrimitives";
import type { SavedProject } from "../types";

interface SortableProjectRowProps {
  project: SavedProject;
  active: boolean;
  onSelect: () => void;
  onRemove: () => void;
}

function SortableProjectRow({
  project,
  active,
  onSelect,
  onRemove,
}: SortableProjectRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: project.path });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
  };

  return (
    <li ref={setNodeRef} style={style} className="relative">
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") onSelect();
        }}
        title={project.path}
        className={`group relative flex cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2.5 transition-colors duration-200 ${
          isDragging
            ? "scale-[1.02] bg-slate-800/95 text-slate-100 shadow-xl ring-1 ring-emerald-400/50"
            : active
              ? "text-emerald-200"
              : "text-slate-300 hover:bg-white/[0.04] hover:text-slate-100"
        }`}
      >
        {active && !isDragging && (
          <motion.div
            layoutId="active-project-pill"
            transition={SPRING_SNAPPY}
            className="pointer-events-none absolute inset-0 rounded-xl bg-emerald-500/14 ring-1 ring-emerald-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
          />
        )}

        <span
          {...attributes}
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          title="拖动排序"
          className="relative z-10 mt-0.5 cursor-grab text-slate-600 opacity-0 transition hover:text-slate-300 active:cursor-grabbing group-hover:opacity-100"
        >
          <GripVertical className="h-4 w-4" />
        </span>

        <FolderGit2
          className={`relative z-10 mt-0.5 h-4.5 w-4.5 shrink-0 transition-colors ${
            active ? "text-emerald-400" : "text-slate-400 group-hover:text-slate-200"
          }`}
        />

        <div className="relative z-10 min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{project.name}</span>
            {project.kind === "ios" && (
              <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.2 text-[10px] font-medium text-sky-300">
                iOS
              </span>
            )}
            {project.kind === "flutter" && (
              <span className="shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.2 text-[10px] font-medium text-cyan-300">
                Flutter
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-xs text-slate-500">{project.path}</div>
        </div>

        <button
          type="button"
          title="从列表移除"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="relative z-10 rounded-md p-1 text-slate-500 opacity-0 transition hover:bg-white/10 hover:text-rose-400 group-hover:opacity-100"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}

export function Sidebar() {
  const {
    config,
    currentProject,
    envStatus,
    buildState,
    theme,
    importProjectViaDialog,
    openProject,
    removeRecentProject,
    reorderRecentProjects,
    setEnvModalOpen,
    setJksModalOpen,
    toggleTheme,
  } = useAppStore();

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = config.recentProjects.findIndex((p) => p.path === active.id);
    const newIndex = config.recentProjects.findIndex((p) => p.path === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const moved = arrayMove(config.recentProjects, oldIndex, newIndex);
    void reorderRecentProjects(moved.map((p) => p.path));
  };

  const jdkOk = Boolean(envStatus?.javaHome);
  const sdkOk = Boolean(envStatus?.androidSdk);
  const envAllOk = jdkOk && sdkOk;

  const shortJdkVersion = envStatus?.javaVersion
    ? envStatus.javaVersion.split(".")[0] === "1"
      ? `JDK ${envStatus.javaVersion.split(".")[1]}`
      : `JDK ${envStatus.javaVersion.split(".")[0]}`
    : "未检测 JDK";

  return (
    <aside className="liquid-glass relative z-10 flex h-full w-72 shrink-0 flex-col border-r border-white/[0.07] select-none">
      {/* Brand Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-emerald-400/25 to-emerald-600/15 text-emerald-300 ring-1 ring-emerald-400/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
            <Package className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-slate-100">
              Android Packer
            </h1>
            <p className="truncate text-xs text-slate-400">多端打包工具 · v0.2</p>
          </div>
        </div>

        <motion.button
          whileTap={{ scale: 0.9 }}
          transition={SPRING_SNAPPY}
          type="button"
          onClick={toggleTheme}
          title={theme === "dark" ? "切换为亮色主题" : "切换为暗色主题"}
          className="liquid-glass-subtle flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] text-slate-300 transition hover:border-white/20 hover:text-amber-300"
        >
          <AnimatePresence mode="wait" initial={false}>
            {theme === "dark" ? (
              <motion.span
                key="sun"
                initial={{ rotate: -45, scale: 0.6, opacity: 0 }}
                animate={{ rotate: 0, scale: 1, opacity: 1 }}
                exit={{ rotate: 45, scale: 0.6, opacity: 0 }}
                transition={SPRING_SNAPPY}
                className="inline-flex"
              >
                <Sun className="h-4.5 w-4.5 text-amber-400" />
              </motion.span>
            ) : (
              <motion.span
                key="moon"
                initial={{ rotate: 45, scale: 0.6, opacity: 0 }}
                animate={{ rotate: 0, scale: 1, opacity: 1 }}
                exit={{ rotate: -45, scale: 0.6, opacity: 0 }}
                transition={SPRING_SNAPPY}
                className="inline-flex"
              >
                <Moon className="h-4.5 w-4.5 text-indigo-500" />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
      </div>

      {/* Import CTA */}
      <div className="p-3.5">
        <motion.button
          whileHover={buildState === "running" ? undefined : { scale: 1.01 }}
          whileTap={buildState === "running" ? undefined : { scale: 0.98 }}
          transition={SPRING_SNAPPY}
          onClick={importProjectViaDialog}
          disabled={buildState === "running"}
          className="liquid-pill-active flex w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FolderPlus className="h-4.5 w-4.5" />
          导入项目
        </motion.button>
        <div className="mt-2 text-center text-xs text-slate-500">
          支持 Android / iOS / Flutter 拖入
        </div>
      </div>

      {/* Recent Projects with dnd-kit drag-to-reorder */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-2">
        <div className="flex items-center justify-between px-2.5 pb-2 pt-1 text-xs font-medium tracking-wider text-slate-500 uppercase">
          <span>最近项目</span>
          <span className="tabular-nums rounded-full bg-white/[0.06] px-2 py-0.5 text-xs text-slate-400">
            <NumberFlow value={config.recentProjects.length} />
          </span>
        </div>

        {config.recentProjects.length === 0 ? (
          <div className="mx-2 rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-3 py-7 text-center text-sm text-slate-500">
            尚未导入项目
            <div className="mt-1.5 text-xs text-slate-600">
              选择或拖入含 gradlew 的工程根目录
            </div>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={config.recentProjects.map((p) => p.path)}
              strategy={verticalListSortingStrategy}
            >
              <ul className="space-y-1">
                {config.recentProjects.map((proj) => (
                  <SortableProjectRow
                    key={proj.path}
                    project={proj}
                    active={currentProject?.path === proj.path}
                    onSelect={() => openProject(proj.path)}
                    onRemove={() => removeRecentProject(proj.path)}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {/* Bottom Toolbox & Environment Status */}
      <div className="space-y-2.5 border-t border-white/[0.06] p-3.5">
        <motion.button
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.985 }}
          transition={SPRING_SNAPPY}
          onClick={() => setJksModalOpen(true)}
          className="liquid-glass-subtle flex w-full items-center gap-2.5 rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-amber-400/40 hover:bg-amber-500/10 hover:text-amber-200"
        >
          <KeyRound className="h-4.5 w-4.5 text-amber-400" />
          <span>生成 / 查看 JKS 证书</span>
        </motion.button>

        <motion.button
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.985 }}
          transition={SPRING_SNAPPY}
          onClick={() => setEnvModalOpen(true)}
          className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
            envAllOk
              ? "liquid-glass-subtle border-white/[0.08] text-slate-300 hover:border-white/15 hover:bg-white/[0.05]"
              : "border-amber-500/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/18"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {envAllOk ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">
                {shortJdkVersion} · {sdkOk ? "SDK 就绪" : "缺少 SDK"}
              </div>
              <div className="mt-0.5 truncate text-xs text-slate-400">
                配置或一键下载 JDK / SDK
              </div>
            </div>
          </div>
          <Settings2 className="h-4.5 w-4.5 shrink-0 text-slate-400" />
        </motion.button>
      </div>
    </aside>
  );
}
