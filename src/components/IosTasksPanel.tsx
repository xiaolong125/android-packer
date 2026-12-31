import { AnimatePresence, motion } from "motion/react";
import {
  Archive,
  Cog,
  Download,
  Hammer,
  Package,
  PanelRightClose,
  Play,
  Shield,
  Smartphone,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import { APPLE_EASE, SPRING_SNAPPY, SpringSwitch } from "./ui/MotionPrimitives";
import type { IosExportMethod } from "../types";

export function IosTasksPanel() {
  const {
    currentProject,
    envStatus,
    gradleTasksPanelOpen,
    buildState,
    runningTaskName,
    cleanBuild,
    iosSigningIdentities,
    iosScheme,
    iosConfiguration,
    iosExportMethod,
    iosTeamId,
    setCleanBuild,
    setIosScheme,
    setIosConfiguration,
    setIosExportMethod,
    setIosTeamId,
    runIosAction,
    setGradleTasksPanelOpen,
  } = useAppStore();

  const ios = currentProject?.ios;
  const isRunning = buildState === "running";
  const isMac = envStatus?.hostOs !== "windows" && envStatus?.hostOs !== "linux";

  const exportMethods: { value: IosExportMethod; label: string }[] = [
    { value: "development", label: "Development（开发测试包）" },
    { value: "ad-hoc", label: "Ad-Hoc（内测分发包）" },
    { value: "app-store-connect", label: "App Store / TestFlight" },
    { value: "enterprise", label: "Enterprise（企业签名包）" },
  ];

  const uniqueTeams = Array.from(
    new Map(
      iosSigningIdentities
        .filter((i) => Boolean(i.teamId))
        .map((i) => [i.teamId!, i]),
    ).values(),
  );

  return (
    <AnimatePresence initial={false}>
      {gradleTasksPanelOpen && currentProject && currentProject.projectKind === "ios" && ios && (
        <motion.aside
          key="ios-tasks-panel"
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
                <Smartphone className="h-4.5 w-4.5 shrink-0 text-sky-400" />
                <span className="truncate text-sm font-semibold text-slate-100">iOS 打包任务</span>
                <span className="truncate rounded bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
                  Xcode
                </span>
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
              {!isMac && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 p-3 text-xs text-amber-200">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    当前为非 macOS 系统
                  </div>
                  iOS 原生编译（xcodebuild）仅支持在 macOS 上本地运行。
                </div>
              )}

              {/* Project Meta */}
              {ios.bundleId && (
                <div className="rounded-xl border border-white/[0.08] bg-[#070b11]/70 px-3 py-2 text-xs">
                  <div className="text-slate-400">Bundle ID</div>
                  <div className="font-mono-code mt-0.5 truncate text-slate-200">{ios.bundleId}</div>
                </div>
              )}

              {/* Configuration Controls */}
              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#070b11]/70 p-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">Scheme</label>
                  <select
                    value={iosScheme}
                    disabled={isRunning}
                    onChange={(e) => setIosScheme(e.target.value)}
                    className="h-9 w-full rounded-lg border border-white/10 bg-[#101622] px-3 text-sm text-slate-100 outline-none focus:border-sky-400"
                  >
                    {ios.schemes.map((s) => (
                      <option key={s} value={s} className="bg-[#0b1019]">
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">构建配置</label>
                    <select
                      value={iosConfiguration}
                      disabled={isRunning}
                      onChange={(e) => setIosConfiguration(e.target.value)}
                      className="h-9 w-full rounded-lg border border-white/10 bg-[#101622] px-2.5 text-sm text-slate-100 outline-none focus:border-sky-400"
                    >
                      {ios.configurations.map((c) => (
                        <option key={c} value={c} className="bg-[#0b1019]">
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-end">
                    <div className="flex h-9 w-full items-center rounded-lg border border-white/[0.08] bg-[#101622] px-2.5">
                      <SpringSwitch
                        checked={cleanBuild}
                        disabled={isRunning}
                        onChange={setCleanBuild}
                        label="先 Clean"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    IPA 导出方式
                  </label>
                  <select
                    value={iosExportMethod}
                    disabled={isRunning}
                    onChange={(e) => setIosExportMethod(e.target.value as IosExportMethod)}
                    className="h-9 w-full rounded-lg border border-white/10 bg-[#101622] px-3 text-sm text-slate-100 outline-none focus:border-sky-400"
                  >
                    {exportMethods.map((m) => (
                      <option key={m.value} value={m.value} className="bg-[#0b1019]">
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-400">
                    <Shield className="h-3.5 w-3.5 text-sky-400" />
                    Team ID（自动签名）
                  </label>
                  <input
                    type="text"
                    value={iosTeamId}
                    disabled={isRunning}
                    onChange={(e) => setIosTeamId(e.target.value)}
                    placeholder="自动读取工程配置或手动输入 10 位 Team ID"
                    className="font-mono-code h-9 w-full rounded-lg border border-white/10 bg-[#101622] px-3 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-sky-400"
                  />
                  {uniqueTeams.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {uniqueTeams.map((ident) => {
                        const active = iosTeamId === ident.teamId;
                        return (
                          <button
                            key={ident.teamId}
                            type="button"
                            disabled={isRunning}
                            onClick={() => setIosTeamId(ident.teamId!)}
                            title={ident.name}
                            className={`rounded-md border px-2 py-0.5 font-mono-code text-[11px] transition ${
                              active
                                ? "border-sky-400 bg-sky-500/20 text-sky-200"
                                : "border-white/10 bg-white/[0.04] text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            {ident.teamId}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Action Cards */}
              <div className="space-y-2">
                <div className="px-1 text-xs font-medium text-slate-400">快捷打包任务</div>

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  type="button"
                  disabled={isRunning || !isMac}
                  onClick={() => void runIosAction("export_ipa")}
                  className="liquid-pill-active flex w-full items-center justify-between rounded-xl px-4 py-3 text-left text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5">
                    {isRunning && runningTaskName === "export_ipa" ? (
                      <Cog className="h-4.5 w-4.5 animate-spin" />
                    ) : (
                      <Package className="h-4.5 w-4.5" />
                    )}
                    <div>
                      <div>打包导出 .ipa</div>
                      <div className="text-xs font-normal opacity-85">
                        Archive + 自动生成 ExportOptions.plist
                      </div>
                    </div>
                  </div>
                  <Play className="h-4 w-4 shrink-0 fill-current" />
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  type="button"
                  disabled={isRunning || !isMac}
                  onClick={() => void runIosAction("archive")}
                  className="liquid-glass-subtle flex w-full items-center justify-between rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-left text-sm text-slate-200 transition hover:border-sky-400/40 hover:bg-white/[0.06] disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5">
                    <Archive className="h-4 w-4 text-indigo-400" />
                    <span>仅归档 .xcarchive</span>
                  </div>
                  <Play className="h-3.5 w-3.5 text-emerald-400 fill-current" />
                </motion.button>

                {ios.hasPodfile && (
                  <motion.button
                    whileTap={{ scale: 0.98 }}
                    transition={SPRING_SNAPPY}
                    type="button"
                    disabled={isRunning || !isMac}
                    onClick={() => void runIosAction("pod_install")}
                    className="liquid-glass-subtle flex w-full items-center justify-between rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-left text-sm text-slate-200 transition hover:border-amber-400/40 hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    <div className="flex items-center gap-2.5">
                      <Download className="h-4 w-4 text-amber-400" />
                      <span>pod install（安装依赖）</span>
                    </div>
                    <Play className="h-3.5 w-3.5 text-emerald-400 fill-current" />
                  </motion.button>
                )}

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  type="button"
                  disabled={isRunning || !isMac}
                  onClick={() => void runIosAction("clean")}
                  className="liquid-glass-subtle flex w-full items-center justify-between rounded-xl border border-white/[0.08] px-3.5 py-2.5 text-left text-sm text-slate-200 transition hover:border-white/20 hover:bg-white/[0.06] disabled:opacity-50"
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="h-4 w-4 text-slate-400" />
                    <span>xcodebuild clean</span>
                  </div>
                  <Hammer className="h-3.5 w-3.5 text-slate-400" />
                </motion.button>
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
