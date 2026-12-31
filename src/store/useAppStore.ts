import { create } from "zustand";
import { api } from "../services/tauri";
import type {
  ActiveView,
  AppConfig,
  BuildArtifact,
  BuildFinishedEvent,
  BuildFormat,
  BuildLogEvent,
  EnvStatus,
  FlutterBuildRequest,
  FlutterExportMethod,
  GradleTaskGroup,
  IosBuildRequest,
  IosExportMethod,
  IosSigningIdentity,
  LogEntry,
  ProjectInfo,
} from "../types";

export type BuildState = "idle" | "running" | "success" | "failed" | "cancelled";
export type ThemeMode = "dark" | "light";

interface ToastMessage {
  type: "info" | "success" | "error";
  text: string;
}

interface AppStore {
  config: AppConfig;
  envStatus: EnvStatus | null;
  envLoading: boolean;

  currentProject: ProjectInfo | null;
  projectLoading: boolean;
  syncingVariants: boolean;

  selectedModule: string;
  selectedVariant: string;
  buildFormat: BuildFormat;
  cleanBuild: boolean;
  noDaemon: boolean;
  extraArgs: string;
  customTasks: string;

  // iOS & Flutter build options
  iosSigningIdentities: IosSigningIdentity[];
  iosScheme: string;
  iosConfiguration: string;
  iosExportMethod: IosExportMethod;
  iosTeamId: string;
  flutterFlavor: string;
  flutterExportMethod: FlutterExportMethod;
  flutterSplitPerAbi: boolean;

  buildState: BuildState;
  activeBuildId: string | null;
  buildStartedAt: number | null;
  lastDurationMs: number | null;
  currentTaskHint: string | null;
  logs: LogEntry[];
  artifacts: BuildArtifact[];

  envModalOpen: boolean;
  activeView: ActiveView;
  gradleTasksPanelOpen: boolean;
  gradleTasksCache: Record<string, GradleTaskGroup[]>;
  gradleTasksLoading: boolean;
  gradleTasksError: string | null;
  runningTaskName: string | null;
  theme: ThemeMode;
  toast: ToastMessage | null;

  initialize: () => Promise<void>;
  refreshEnv: (projectPath?: string | null) => Promise<void>;
  saveEnv: (
    javaHome: string | null,
    androidSdk: string | null,
    flutterSdk: string | null,
  ) => Promise<void>;
  applyInstalledEnv: (cfg: AppConfig, env: EnvStatus) => void;
  refreshIosIdentities: () => Promise<void>;

  importProjectViaDialog: () => Promise<void>;
  openProject: (path: string) => Promise<void>;
  removeRecentProject: (path: string) => Promise<void>;
  reorderRecentProjects: (paths: string[]) => Promise<void>;
  syncVariantsFromGradle: () => Promise<void>;

  setSelectedModule: (moduleName: string) => void;
  setSelectedVariant: (variant: string) => void;
  setBuildFormat: (format: BuildFormat) => void;
  setCleanBuild: (clean: boolean) => void;
  setNoDaemon: (noDaemon: boolean) => void;
  setExtraArgs: (args: string) => void;
  setCustomTasks: (tasks: string) => void;
  setIosScheme: (scheme: string) => void;
  setIosConfiguration: (config: string) => void;
  setIosExportMethod: (method: IosExportMethod) => void;
  setIosTeamId: (teamId: string) => void;
  setFlutterFlavor: (flavor: string) => void;
  setFlutterExportMethod: (method: FlutterExportMethod) => void;
  setFlutterSplitPerAbi: (split: boolean) => void;

  startBuild: () => Promise<void>;
  runGradleTask: (fullTask: string) => Promise<void>;
  runIosAction: (action: IosBuildRequest["action"]) => Promise<void>;
  runFlutterAction: (action: FlutterBuildRequest["action"]) => Promise<void>;
  cancelBuild: () => Promise<void>;
  stopDaemons: () => Promise<void>;
  fetchGradleTasks: (force?: boolean) => Promise<void>;
  setGradleTasksPanelOpen: (open: boolean) => void;

  appendLog: (event: BuildLogEvent) => void;
  appendLogs: (events: BuildLogEvent[]) => void;
  handleBuildFinished: (event: BuildFinishedEvent) => void;
  clearLogs: () => void;

  setEnvModalOpen: (open: boolean) => void;
  setActiveView: (view: ActiveView) => void;
  toggleTheme: () => void;
  showToast: (type: ToastMessage["type"], text: string) => void;
  clearToast: () => void;
}

const MAX_LOG_LINES = 20000;
let nextLogId = 1;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function pickDefaultVariant(variants: string[]): string {
  if (variants.includes("release")) return "release";
  const anyRelease = variants.find((v) => v.toLowerCase().endsWith("release"));
  if (anyRelease) return anyRelease;
  return variants[0] ?? "release";
}

export const useAppStore = create<AppStore>((set, get) => ({
  config: {
    recentProjects: [],
    customJavaHome: null,
    customAndroidSdk: null,
    customFlutterSdk: null,
  },
  envStatus: null,
  envLoading: false,

  currentProject: null,
  projectLoading: false,
  syncingVariants: false,

  selectedModule: "",
  selectedVariant: "release",
  buildFormat: "apk",
  cleanBuild: false,
  noDaemon: false,
  extraArgs: "",
  customTasks: "",

  iosSigningIdentities: [],
  iosScheme: "",
  iosConfiguration: "Release",
  iosExportMethod: "development",
  iosTeamId: "",
  flutterFlavor: "",
  flutterExportMethod: "development",
  flutterSplitPerAbi: false,

  buildState: "idle",
  activeBuildId: null,
  buildStartedAt: null,
  lastDurationMs: null,
  currentTaskHint: null,
  logs: [],
  artifacts: [],

  envModalOpen: false,
  activeView: "workspace",
  gradleTasksPanelOpen: true,
  gradleTasksCache: {},
  gradleTasksLoading: false,
  gradleTasksError: null,
  runningTaskName: null,
  theme:
    typeof window !== "undefined" && localStorage.getItem("android-packer-theme") === "light"
      ? "light"
      : "dark",
  toast: null,

  showToast: (type, text) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { type, text } });
    toastTimer = setTimeout(() => {
      set({ toast: null });
    }, 4500);
  },

  clearToast: () => set({ toast: null }),

  initialize: async () => {
    try {
      const cfg = await api.getAppConfig();
      set({ config: cfg });
      const lastProject =
        cfg.recentProjects.reduce<typeof cfg.recentProjects[number] | null>(
          (latest, item) => (!latest || item.lastOpened > latest.lastOpened ? item : latest),
          null,
        );
      await get().refreshEnv(lastProject?.path ?? null);

      if (lastProject) {
        try {
          await get().openProject(lastProject.path);
        } catch {
          // Ignore if last opened folder was deleted/moved
        }
      }
    } catch (err) {
      get().showToast("error", `初始化失败: ${String(err)}`);
    }
  },

  refreshEnv: async (projectPath) => {
    set({ envLoading: true });
    try {
      const env = await api.checkEnvironment(projectPath ?? get().currentProject?.path ?? null);
      set({ envStatus: env });
    } catch (err) {
      get().showToast("error", `环境检测失败: ${String(err)}`);
    } finally {
      set({ envLoading: false });
    }
  },

  saveEnv: async (javaHome, androidSdk, flutterSdk) => {
    set({ envLoading: true });
    try {
      const [cfg, env] = await api.saveEnvConfig(
        javaHome,
        androidSdk,
        flutterSdk,
        get().currentProject?.path ?? null,
      );
      set({ config: cfg, envStatus: env, envModalOpen: false });
      get().showToast("success", "环境配置已保存并重新校验");
    } catch (err) {
      get().showToast("error", `保存环境配置失败: ${String(err)}`);
    } finally {
      set({ envLoading: false });
    }
  },

  applyInstalledEnv: (cfg, env) => {
    set({ config: cfg, envStatus: env });
  },

  refreshIosIdentities: async () => {
    try {
      const ids = await api.listIosSigningIdentities();
      set((prev) => ({
        iosSigningIdentities: ids,
        ...(!prev.iosTeamId && ids[0]?.teamId ? { iosTeamId: ids[0].teamId } : {}),
      }));
    } catch {
      // Ignore on non-macOS
    }
  },

  importProjectViaDialog: async () => {
    const dir = await api.pickDirectory("选择 Android / iOS / Flutter 项目根目录");
    if (!dir) return;
    await get().openProject(dir);
  },

  openProject: async (path) => {
    if (get().buildState === "running") {
      get().showToast("error", "当前正在打包中，请先停止构建再切换项目");
      return;
    }
    set({ projectLoading: true });
    try {
      const info = await api.openAndroidProject(path);
      const cfg = await api.getAppConfig();
      const firstMod = info.modules[0];
      const iosMeta = info.ios ?? info.flutter?.iosMeta ?? null;
      const defaultScheme = iosMeta?.schemes[0] ?? "";
      const defaultConfig =
        iosMeta?.configurations.find((c) => c.toLowerCase() === "release") ??
        iosMeta?.configurations[0] ??
        "Release";
      const existingIdentities = get().iosSigningIdentities;
      const defaultTeam =
        iosMeta?.detectedTeamId ??
        existingIdentities.find((id) => id.teamId)?.teamId ??
        "";

      set({
        currentProject: info,
        config: cfg,
        activeView: "workspace",
        selectedModule: firstMod?.name ?? ":app",
        selectedVariant: pickDefaultVariant(firstMod?.variants ?? ["debug", "release"]),
        iosScheme: defaultScheme,
        iosConfiguration: defaultConfig,
        iosTeamId: defaultTeam,
        flutterFlavor: info.flutter?.flavors[0] ?? "",
        artifacts: [],
        buildState: "idle",
        lastDurationMs: null,
        currentTaskHint: null,
      });
      await get().refreshEnv(info.path);
      if (info.projectKind === "ios" || info.projectKind === "flutter") {
        void get().refreshIosIdentities();
      }
    } catch (err) {
      get().showToast("error", String(err));
    } finally {
      set({ projectLoading: false });
    }
  },

  removeRecentProject: async (path) => {
    try {
      const cfg = await api.removeRecentProject(path);
      const current = get().currentProject;
      set({
        config: cfg,
        ...(current && current.path === path ? { currentProject: null } : {}),
      });
    } catch (err) {
      get().showToast("error", String(err));
    }
  },

  reorderRecentProjects: async (paths) => {
    // Optimistically update UI immediately for smooth dnd-kit settle
    set((prev) => {
      const byPath = new Map(prev.config.recentProjects.map((p) => [p.path, p]));
      const ordered = paths
        .map((p) => byPath.get(p))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return {
        config: { ...prev.config, recentProjects: ordered },
      };
    });
    try {
      const cfg = await api.reorderRecentProjects(paths);
      set({ config: cfg });
    } catch (err) {
      get().showToast("error", String(err));
    }
  },

  syncVariantsFromGradle: async () => {
    const { currentProject, selectedModule, buildState } = get();
    if (!currentProject || !selectedModule) return;
    if (buildState === "running") {
      get().showToast("error", "打包进行中，无法同时同步变体");
      return;
    }

    set({ syncingVariants: true });
    try {
      const variants = await api.syncModuleVariants(currentProject.path, selectedModule);
      const updatedModules = currentProject.modules.map((m) =>
        m.name === selectedModule ? { ...m, variants, source: "gradle" } : m,
      );
      const nextVariant = variants.includes(get().selectedVariant)
        ? get().selectedVariant
        : pickDefaultVariant(variants);
      set({
        currentProject: { ...currentProject, modules: updatedModules },
        selectedVariant: nextVariant,
      });
      get().showToast("success", `已从 Gradle 同步 ${variants.length} 个变体`);
    } catch (err) {
      get().showToast("error", String(err));
    } finally {
      set({ syncingVariants: false });
    }
  },

  setSelectedModule: (moduleName) => {
    const mod = get().currentProject?.modules.find((m) => m.name === moduleName);
    set({
      selectedModule: moduleName,
      selectedVariant: pickDefaultVariant(mod?.variants ?? ["debug", "release"]),
    });
  },

  setSelectedVariant: (variant) => set({ selectedVariant: variant }),
  setBuildFormat: (format) => set({ buildFormat: format }),
  setCleanBuild: (clean) => set({ cleanBuild: clean }),
  setNoDaemon: (noDaemon) => set({ noDaemon }),
  setExtraArgs: (args) => set({ extraArgs: args }),
  setCustomTasks: (tasks) => set({ customTasks: tasks }),
  setIosScheme: (scheme) => set({ iosScheme: scheme }),
  setIosConfiguration: (configuration) => set({ iosConfiguration: configuration }),
  setIosExportMethod: (method) => set({ iosExportMethod: method }),
  setIosTeamId: (teamId) => set({ iosTeamId: teamId }),
  setFlutterFlavor: (flavor) => set({ flutterFlavor: flavor }),
  setFlutterExportMethod: (method) => set({ flutterExportMethod: method }),
  setFlutterSplitPerAbi: (split) => set({ flutterSplitPerAbi: split }),

  startBuild: async () => {
    const state = get();
    if (!state.currentProject) {
      state.showToast("error", "请先导入一个 Android 项目");
      return;
    }
    if (state.buildState === "running") return;

    const mod = state.currentProject.modules.find((m) => m.name === state.selectedModule);
    const moduleRel = mod?.relativePath ?? state.selectedModule.replace(/^:/, "");

    set({
      logs: [],
      artifacts: [],
      buildState: "running",
      buildStartedAt: Date.now(),
      lastDurationMs: null,
      currentTaskHint: "正在启动 Gradle...",
    });

    try {
      const buildId = await api.startBuild({
        projectPath: state.currentProject.path,
        module: state.selectedModule,
        moduleRelativePath: moduleRel,
        variant: state.selectedVariant,
        format: state.buildFormat,
        clean: state.cleanBuild,
        noDaemon: state.noDaemon,
        extraArgs: state.extraArgs,
        customTasks: state.customTasks.trim() ? state.customTasks.trim() : null,
      });
      set({ activeBuildId: buildId });
    } catch (err) {
      set({
        buildState: "failed",
        activeBuildId: null,
        buildStartedAt: null,
        currentTaskHint: null,
        runningTaskName: null,
      });
      get().showToast("error", String(err));
    }
  },

  runGradleTask: async (fullTask) => {
    const state = get();
    if (!state.currentProject) {
      state.showToast("error", "请先导入一个 Android 项目");
      return;
    }
    if (state.buildState === "running") {
      state.showToast("error", "当前已有任务正在运行，请先中断后再执行");
      return;
    }

    const mod = state.currentProject.modules.find((m) => m.name === state.selectedModule);
    const moduleRel = mod?.relativePath ?? state.selectedModule.replace(/^:/, "");
    const shortName = (fullTask.split(":").pop() ?? fullTask).toLowerCase();
    const shouldPrependClean =
      state.cleanBuild &&
      shortName !== "clean" &&
      (shortName.startsWith("assemble") ||
        shortName.startsWith("bundle") ||
        shortName.startsWith("package") ||
        shortName === "build" ||
        shortName.startsWith("install"));

    set({
      logs: [],
      artifacts: [],
      buildState: "running",
      buildStartedAt: Date.now(),
      lastDurationMs: null,
      currentTaskHint: fullTask,
      runningTaskName: fullTask,
    });

    try {
      const buildId = await api.startBuild({
        projectPath: state.currentProject.path,
        module: state.selectedModule,
        moduleRelativePath: moduleRel,
        variant: state.selectedVariant,
        format: state.buildFormat,
        clean: shouldPrependClean,
        noDaemon: state.noDaemon,
        extraArgs: state.extraArgs,
        customTasks: fullTask,
      });
      set({ activeBuildId: buildId });
    } catch (err) {
      set({
        buildState: "failed",
        activeBuildId: null,
        buildStartedAt: null,
        currentTaskHint: null,
        runningTaskName: null,
      });
      get().showToast("error", String(err));
    }
  },

  runIosAction: async (action) => {
    const state = get();
    if (!state.currentProject || !state.currentProject.ios) {
      state.showToast("error", "当前项目不是 iOS 工程");
      return;
    }
    if (state.buildState === "running") {
      state.showToast("error", "当前已有任务正在运行，请先中断后再执行");
      return;
    }

    const ios = state.currentProject.ios;
    const scheme = state.iosScheme || ios.schemes[0] || state.currentProject.name;
    const actionLabel =
      action === "export_ipa"
        ? `iOS 打包导出 .ipa (${scheme})`
        : action === "archive"
          ? `iOS 归档 .xcarchive (${scheme})`
          : action === "pod_install"
            ? "pod install"
            : `xcodebuild clean (${scheme})`;

    set({
      logs: [],
      artifacts: [],
      buildState: "running",
      buildStartedAt: Date.now(),
      lastDurationMs: null,
      currentTaskHint: actionLabel,
      runningTaskName: action,
    });

    try {
      const buildId = await api.startIosBuild({
        projectPath: state.currentProject.path,
        action,
        workspacePath: ios.workspacePath,
        xcodeprojPath: ios.xcodeprojPath,
        scheme,
        configuration: state.iosConfiguration || "Release",
        exportMethod: state.iosExportMethod,
        teamId: state.iosTeamId.trim() || null,
        cleanFirst: state.cleanBuild && (action === "export_ipa" || action === "archive"),
        extraArgs: state.extraArgs,
      });
      set({ activeBuildId: buildId });
    } catch (err) {
      set({
        buildState: "failed",
        activeBuildId: null,
        buildStartedAt: null,
        currentTaskHint: null,
        runningTaskName: null,
      });
      get().showToast("error", String(err));
    }
  },

  runFlutterAction: async (action) => {
    const state = get();
    if (!state.currentProject || state.currentProject.projectKind !== "flutter") {
      state.showToast("error", "当前项目不是 Flutter 工程");
      return;
    }
    if (state.buildState === "running") {
      state.showToast("error", "当前已有任务正在运行，请先中断后再执行");
      return;
    }

    const labelMap: Record<FlutterBuildRequest["action"], string> = {
      apk_release: "flutter build apk --release",
      apk_debug: "flutter build apk --debug",
      aab_release: "flutter build appbundle --release",
      ipa: `flutter build ipa --export-method ${state.flutterExportMethod}`,
      clean: "flutter clean",
      pub_get: "flutter pub get",
      pod_install: "pod install (ios)",
    };

    set({
      logs: [],
      artifacts: [],
      buildState: "running",
      buildStartedAt: Date.now(),
      lastDurationMs: null,
      currentTaskHint: labelMap[action],
      runningTaskName: action,
    });

    try {
      const buildId = await api.startFlutterBuild({
        projectPath: state.currentProject.path,
        action,
        flavor: state.flutterFlavor.trim() || null,
        exportMethod: action === "ipa" ? state.flutterExportMethod : null,
        splitPerAbi: state.flutterSplitPerAbi,
        cleanFirst: state.cleanBuild,
        extraArgs: state.extraArgs,
      });
      set({ activeBuildId: buildId });
    } catch (err) {
      set({
        buildState: "failed",
        activeBuildId: null,
        buildStartedAt: null,
        currentTaskHint: null,
        runningTaskName: null,
      });
      get().showToast("error", String(err));
    }
  },

  fetchGradleTasks: async (force = false) => {
    const { currentProject, selectedModule, gradleTasksCache, gradleTasksLoading } = get();
    if (!currentProject || !selectedModule) return;
    const key = `${currentProject.path}::${selectedModule}`;
    if (!force && gradleTasksCache[key]) {
      set({ gradleTasksError: null });
      return;
    }
    if (gradleTasksLoading) return;

    set({ gradleTasksLoading: true, gradleTasksError: null });
    try {
      const groups = await api.listGradleTasks(currentProject.path, selectedModule);
      set((prev) => ({
        gradleTasksCache: { ...prev.gradleTasksCache, [key]: groups },
        gradleTasksLoading: false,
        gradleTasksError: null,
      }));
    } catch (err) {
      set({
        gradleTasksLoading: false,
        gradleTasksError: String(err),
      });
    }
  },

  setGradleTasksPanelOpen: (open) => set({ gradleTasksPanelOpen: open }),

  cancelBuild: async () => {
    const buildId = get().activeBuildId;
    if (!buildId) return;
    try {
      set({ currentTaskHint: "正在中断构建进程..." });
      await api.cancelBuild(buildId);
    } catch (err) {
      get().showToast("error", String(err));
    }
  },

  stopDaemons: async () => {
    const project = get().currentProject;
    if (!project) return;
    try {
      const msg = await api.stopGradleDaemons(project.path);
      get().showToast("info", msg || "已停止 Gradle Daemons");
    } catch (err) {
      get().showToast("error", String(err));
    }
  },

  appendLog: (event) => {
    get().appendLogs([event]);
  },

  appendLogs: (events) => {
    if (events.length === 0) return;
    const activeId = get().activeBuildId;
    const valid = activeId ? events.filter((e) => e.buildId === activeId) : events;
    if (valid.length === 0) return;

    let latestTask: string | null = null;
    const newEntries: LogEntry[] = valid.map((event) => {
      const taskMatch = event.line.match(/^>\s*Task\s+(:[^\s]+)/);
      if (taskMatch) latestTask = taskMatch[1];
      return {
        id: nextLogId++,
        line: event.line,
        stream: event.stream,
        timestamp: event.timestamp,
      };
    });

    set((prev) => {
      const combined = prev.logs.concat(newEntries);
      const nextLogs =
        combined.length > MAX_LOG_LINES
          ? combined.slice(combined.length - MAX_LOG_LINES)
          : combined;
      return {
        logs: nextLogs,
        ...(latestTask ? { currentTaskHint: latestTask } : {}),
      };
    });
  },

  handleBuildFinished: (event) => {
    const activeId = get().activeBuildId;
    if (activeId && event.buildId !== activeId) return;

    set({
      buildState: event.status,
      activeBuildId: null,
      buildStartedAt: null,
      lastDurationMs: event.durationMs,
      currentTaskHint: null,
      runningTaskName: null,
      artifacts: event.artifacts,
    });

    if (event.status === "success") {
      get().showToast(
        "success",
        event.artifacts.length > 0
          ? `打包完成（${(event.durationMs / 1000).toFixed(1)}s），已定位 ${event.artifacts.length} 个产物`
          : `任务执行完成（${(event.durationMs / 1000).toFixed(1)}s）`,
      );
    } else if (event.status === "cancelled") {
      get().showToast("info", "已中断当前构建");
    } else {
      get().showToast("error", event.errorMessage || "Gradle 打包失败，请查看日志");
    }
  },

  clearLogs: () => set({ logs: [] }),
  setEnvModalOpen: (open) => set({ envModalOpen: open }),
  setActiveView: (view) => set({ activeView: view }),
  toggleTheme: () =>
    set((prev) => {
      const next: ThemeMode = prev.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("android-packer-theme", next);
      } catch {
        // ignore storage errors
      }
      return { theme: next };
    }),
}));
