import { useCallback, useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  KeyRound,
  FolderOpen,
  ShieldCheck,
  SearchCheck,
  Loader2,
  Eye,
  EyeOff,
  Upload,
  Sparkles,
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
import type { JksInfoResult, ProjectSigningConfig } from "../types";

type ActiveTab = "generate" | "inspect";
type DslType = "kts" | "groovy";

export function KeystorePage() {
  const {
    activeView,
    envModalOpen,
    setActiveView,
    setEnvModalOpen,
    envStatus,
    currentProject,
    selectedModule,
    showToast,
  } = useAppStore();

  const isActive = activeView === "keystore" && !envModalOpen;

  const [tab, setTab] = useState<ActiveTab>("inspect");
  const [signingConfigs, setSigningConfigs] = useState<ProjectSigningConfig[]>([]);
  const [appliedConfigName, setAppliedConfigName] = useState<string | null>(null);

  // Generate form state
  const [outputPath, setOutputPath] = useState("");
  const [storePassword, setStorePassword] = useState("");
  const [confirmStorePassword, setConfirmStorePassword] = useState("");
  const [keyAlias, setKeyAlias] = useState("key0");
  const [samePassword, setSamePassword] = useState(true);
  const [keyPassword, setKeyPassword] = useState("");
  const [validityYears, setValidityYears] = useState(25);
  const [keySize, setKeySize] = useState(2048);
  const [storeType, setStoreType] = useState<"JKS" | "PKCS12">("JKS");
  const [cn, setCn] = useState("");
  const [ou, setOu] = useState("");
  const [o, setO] = useState("");
  const [l, setL] = useState("");
  const [st, setSt] = useState("");
  const [c, setC] = useState("CN");
  const [overwrite, setOverwrite] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);

  // Inspect form state
  const [inspectPath, setInspectPath] = useState("");
  const [inspectPassword, setInspectPassword] = useState("");
  const [inspectAlias, setInspectAlias] = useState("");
  const [showInspectPassword, setShowInspectPassword] = useState(false);

  // Shared result / loading
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<JksInfoResult | null>(null);
  const [resultSource, setResultSource] = useState<ActiveTab | null>(null);
  const [dslType, setDslType] = useState<DslType>("kts");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const applySigningConfigToInspect = useCallback((cfg: ProjectSigningConfig) => {
    if (cfg.storeFile) setInspectPath(cfg.storeFile);
    if (cfg.storePassword) setInspectPassword(cfg.storePassword);
    if (cfg.keyAlias) setInspectAlias(cfg.keyAlias);
    setAppliedConfigName(cfg.name);
  }, []);

  const applySigningConfigToGenerate = useCallback(
    (cfg: ProjectSigningConfig) => {
      if (cfg.keyAlias) setKeyAlias(cfg.keyAlias);
      if (cfg.storePassword) {
        setStorePassword(cfg.storePassword);
        setConfirmStorePassword(cfg.storePassword);
      }
      if (cfg.keyPassword && cfg.keyPassword !== cfg.storePassword) {
        setSamePassword(false);
        setKeyPassword(cfg.keyPassword);
      } else if (cfg.storePassword) {
        setSamePassword(true);
      }
      showToast("info", `已带入项目 ${cfg.name} 的别名与密码`);
    },
    [showToast],
  );

  // Auto-detect project signing configs when page opens or project changes
  useEffect(() => {
    if (!currentProject) {
      setSigningConfigs([]);
      setAppliedConfigName(null);
      return;
    }

    const mod = currentProject.modules.find((m) => m.name === selectedModule);
    const relPath = mod?.relativePath ?? selectedModule.replace(/^:/, "");

    let cancelled = false;
    api
      .getProjectSigningConfigs(currentProject.path, relPath)
      .then((configs) => {
        if (cancelled) return;
        setSigningConfigs(configs);
        if (configs.length > 0) {
          applySigningConfigToInspect(configs[0]);
        } else {
          setAppliedConfigName(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSigningConfigs([]);
          setAppliedConfigName(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentProject, selectedModule, applySigningConfigToInspect]);

  const handleDropSavePath = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      const info = await api.inspectDroppedPath(first);
      if (info.isDir) {
        const sep = info.path.includes("\\") ? "\\" : "/";
        const cleanDir = info.path.replace(/[\\/]+$/, "");
        const defaultName = currentProject ? `${currentProject.name}-release.jks` : "release-key.jks";
        const full = `${cleanDir}${sep}${defaultName}`;
        setOutputPath(full);
        showToast("info", `已设保存路径：${full}`);
      } else {
        setOutputPath(info.path);
        showToast("info", `已填入路径：${info.path}`);
      }
    },
    [currentProject, showToast],
  );

  const handleDropInspectFile = useCallback(
    async (paths: string[]) => {
      const first = paths[0];
      if (!first) return;
      const info = await api.inspectDroppedPath(first);
      if (info.isDir) {
        showToast("error", "请拖入具体的 .jks / .keystore 证书文件，而不是文件夹");
        return;
      }
      setInspectPath(info.path);
      showToast("info", `已载入证书文件：${info.fileName ?? info.path}`);
    },
    [showToast],
  );

  const saveDrop = useDropZone("jks-save-path", handleDropSavePath, {
    enabled: isActive && tab === "generate",
    priority: 20,
    fallback: true,
  });

  const inspectDrop = useDropZone("jks-inspect-path", handleDropInspectFile, {
    enabled: isActive && tab === "inspect",
    priority: 20,
    fallback: true,
  });

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      showToast("success", "已复制到剪贴板");
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      showToast("error", "复制失败");
    }
  };

  const handlePickSavePath = async () => {
    const defaultName = currentProject ? `${currentProject.name}-release.jks` : "release-key.jks";
    const selected = await api.pickJksSavePath(defaultName);
    if (selected) {
      setOutputPath(
        selected.endsWith(".jks") || selected.endsWith(".keystore") ? selected : `${selected}.jks`,
      );
    }
  };

  const handlePickInspectFile = async () => {
    const selected = await api.pickJksFile("选择已有 JKS / Keystore 文件");
    if (selected) setInspectPath(selected);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!outputPath.trim()) {
      setErrorMsg("请先选择 .jks 文件保存路径");
      return;
    }
    if (storePassword.length < 6) {
      setErrorMsg("Keystore 密码至少需要 6 个字符");
      return;
    }
    if (storePassword !== confirmStorePassword) {
      setErrorMsg("两次输入的 Keystore 密码不一致");
      return;
    }
    const effectiveKeyPassword = samePassword ? storePassword : keyPassword;
    if (effectiveKeyPassword.length < 6) {
      setErrorMsg("Key 密码至少需要 6 个字符");
      return;
    }
    if (!keyAlias.trim()) {
      setErrorMsg("请输入密钥别名 (Alias)");
      return;
    }

    setLoading(true);
    try {
      const info = await api.generateJks({
        outputPath: outputPath.trim(),
        storePassword,
        keyAlias: keyAlias.trim(),
        keyPassword: effectiveKeyPassword,
        validityYears,
        keyAlg: "RSA",
        keySize,
        storeType,
        cn,
        ou,
        o,
        l,
        st,
        c,
        overwrite,
      });
      setResult(info);
      setResultSource("generate");
      showToast("success", "JKS 签名证书已生成！");
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!inspectPath.trim()) {
      setErrorMsg("请先选择证书文件");
      return;
    }
    if (!inspectPassword) {
      setErrorMsg("请输入 Keystore 密码");
      return;
    }

    setLoading(true);
    try {
      const info = await api.inspectJks({
        filePath: inspectPath.trim(),
        storePassword: inspectPassword,
        keyAlias: inspectAlias.trim() || null,
      });
      setResult(info);
      setResultSource("inspect");
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const buildAllFingerprintsText = (info: JksInfoResult) => {
    const lines: string[] = [];
    if (info.sha1) lines.push(`SHA-1: ${info.sha1}`);
    if (info.sha256) lines.push(`SHA-256: ${info.sha256}`);
    if (info.keyHash) lines.push(`Hash Key: ${info.keyHash}`);
    return lines.join("\n");
  };

  const buildGradleSnippet = (info: JksInfoResult) => {
    const escapedPath = info.filePath.replace(/\\/g, "/");
    const alias = info.keyAlias || keyAlias || "key0";
    if (dslType === "kts") {
      return `signingConfigs {
    create("release") {
        storeFile = file("${escapedPath}")
        storePassword = System.getenv("KEYSTORE_PASSWORD") ?: "YOUR_STORE_PASSWORD"
        keyAlias = "${alias}"
        keyPassword = System.getenv("KEY_PASSWORD") ?: "YOUR_KEY_PASSWORD"
    }
}`;
    }
    return `signingConfigs {
    release {
        storeFile file("${escapedPath}")
        storePassword System.getenv("KEYSTORE_PASSWORD") ?: "YOUR_STORE_PASSWORD"
        keyAlias "${alias}"
        keyPassword System.getenv("KEY_PASSWORD") ?: "YOUR_KEY_PASSWORD"
    }
}`;
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: APPLE_EASE }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Page Header Bar */}
      <header
        data-tauri-drag-region
        className="liquid-glass relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-6 py-3"
      >
        <div data-tauri-drag-region className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-400/30">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-slate-100">
              签名证书工具 (JKS)
            </h2>
            <p className="text-xs text-slate-400">
              查看已有 JKS 指纹（SHA-1 / SHA-256 / Hash Key）或生成新的发布签名证书
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Segmented Mode Switcher */}
          <div className="flex rounded-xl border border-white/[0.08] bg-black/20 p-1">
            <button
              type="button"
              onClick={() => {
                setTab("inspect");
                setErrorMsg(null);
              }}
              className={`relative flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                tab === "inspect" ? "text-amber-200" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab === "inspect" && (
                <motion.span
                  layoutId="jks-page-tab-pill"
                  transition={SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-0 rounded-lg bg-amber-500/20 ring-1 ring-amber-400/35"
                />
              )}
              <SearchCheck className="relative z-10 h-4 w-4" />
              <span className="relative z-10">查看签名指纹</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("generate");
                setErrorMsg(null);
              }}
              className={`relative flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${
                tab === "generate" ? "text-amber-200" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab === "generate" && (
                <motion.span
                  layoutId="jks-page-tab-pill"
                  transition={SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-0 rounded-lg bg-amber-500/20 ring-1 ring-amber-400/35"
                />
              )}
              <ShieldCheck className="relative z-10 h-4 w-4" />
              <span className="relative z-10">生成新 JKS</span>
            </button>
          </div>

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

      {/* Scrollable Main Content */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-4xl space-y-5">
          {!envStatus?.keytoolPath && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              <span>
                未检测到 JDK 内置的 <code>keytool</code>，请先配置或一键下载便携 JDK。
              </span>
              <button
                type="button"
                onClick={() => setEnvModalOpen(true)}
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
              >
                前往一键下载 JDK
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Form Card */}
          <div className="liquid-glass-subtle rounded-2xl border border-white/[0.08] p-6">
            {tab === "generate" ? (
              <form onSubmit={handleGenerate} className="space-y-5">
                {signingConfigs.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-sm">
                    <div className="flex items-center gap-2 text-emerald-300">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>检测到当前项目签名配置，可一键带入别名与密码：</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {signingConfigs.map((cfg) => (
                        <button
                          key={`${cfg.source}-${cfg.name}`}
                          type="button"
                          onClick={() => applySigningConfigToGenerate(cfg)}
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
                        >
                          带入 {cfg.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Output path */}
                <div
                  {...saveDrop.dropZoneProps}
                  className={`rounded-xl border transition ${
                    saveDrop.isOver
                      ? "border-amber-400 bg-amber-500/12 p-3 ring-2 ring-amber-400/30"
                      : saveDrop.isDragging
                        ? "border-dashed border-slate-600 bg-slate-900/60 p-3"
                        : "border-transparent"
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="block text-sm font-medium text-slate-200">
                      JKS 保存路径 <span className="text-rose-400">*</span>
                    </label>
                    <span className="flex items-center gap-1 text-xs text-slate-400">
                      <Upload className="h-3.5 w-3.5" />
                      可拖入目标文件夹或 .jks 文件
                    </span>
                  </div>
                  <div className="flex gap-2.5">
                    <input
                      type="text"
                      value={outputPath}
                      onChange={(e) => setOutputPath(e.target.value)}
                      placeholder="选择或直接拖入文件夹 / .jks 文件"
                      className="font-mono-code h-10 flex-1 rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={handlePickSavePath}
                      className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 text-sm font-medium text-slate-200 transition hover:bg-slate-700"
                    >
                      <FolderOpen className="h-4 w-4" />
                      选择路径
                    </button>
                  </div>
                </div>

                {/* Passwords */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      Keystore 密码（≥ 6 位）<span className="text-rose-400">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPasswords ? "text" : "password"}
                        value={storePassword}
                        onChange={(e) => setStorePassword(e.target.value)}
                        placeholder="请输入密码"
                        className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] pr-10 pl-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasswords((v) => !v)}
                        className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                      >
                        {showPasswords ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      确认 Keystore 密码 <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={confirmStorePassword}
                      onChange={(e) => setConfirmStorePassword(e.target.value)}
                      placeholder="再次输入密码"
                      className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                {/* Alias / Validity / Format */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      Key Alias (别名) <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={keyAlias}
                      onChange={(e) => setKeyAlias(e.target.value)}
                      placeholder="key0"
                      className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      有效期（年）
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={validityYears}
                      onChange={(e) => setValidityYears(Number(e.target.value) || 25)}
                      className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-200">格式</label>
                      <select
                        value={storeType}
                        onChange={(e) => {
                          const next = e.target.value as "JKS" | "PKCS12";
                          setStoreType(next);
                          if (next === "PKCS12") setSamePassword(true);
                        }}
                        className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-2.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                      >
                        <option value="JKS">JKS</option>
                        <option value="PKCS12">PKCS12</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-200">RSA 位数</label>
                      <select
                        value={keySize}
                        onChange={(e) => setKeySize(Number(e.target.value))}
                        className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-2.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                      >
                        <option value={2048}>2048</option>
                        <option value={4096}>4096</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Toggles */}
                <div className="flex flex-wrap items-center gap-6">
                  <SpringSwitch
                    checked={samePassword}
                    disabled={storeType === "PKCS12"}
                    onChange={setSamePassword}
                    accent="amber"
                    label="Key 密码与 Keystore 密码一致（推荐）"
                  />

                  <SpringSwitch
                    checked={overwrite}
                    onChange={setOverwrite}
                    accent="rose"
                    label="若文件已存在则允许覆盖"
                  />
                </div>

                {!samePassword && (
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      独立 Key 密码（≥ 6 位）
                    </label>
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={keyPassword}
                      onChange={(e) => setKeyPassword(e.target.value)}
                      placeholder="请输入 Key 密码"
                      className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                  </div>
                )}

                {/* Certificate DN */}
                <div className="rounded-xl border border-white/[0.07] bg-[#0b0f16]/70 p-4">
                  <div className="mb-3 text-sm font-medium text-slate-200">
                    证书主体信息（选填，至少填一项即可）
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                    <input
                      type="text"
                      value={cn}
                      onChange={(e) => setCn(e.target.value)}
                      placeholder="姓名 / 应用名 (CN)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={ou}
                      onChange={(e) => setOu(e.target.value)}
                      placeholder="部门 / 团队 (OU)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={o}
                      onChange={(e) => setO(e.target.value)}
                      placeholder="公司 / 组织 (O)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={l}
                      onChange={(e) => setL(e.target.value)}
                      placeholder="城市 (L)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={st}
                      onChange={(e) => setSt(e.target.value)}
                      placeholder="省份 / 州 (ST)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="text"
                      value={c}
                      onChange={(e) => setC(e.target.value)}
                      placeholder="国家代码 (如 CN)"
                      className="h-9 rounded-lg border border-slate-800 bg-[#101620] px-3 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={loading || !envStatus?.keytoolPath}
                    className="flex h-10 items-center gap-2 rounded-xl bg-amber-500 px-6 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="h-4.5 w-4.5 animate-spin" />
                    ) : (
                      <KeyRound className="h-4.5 w-4.5" />
                    )}
                    {loading ? "正在生成..." : "生成 JKS 证书"}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleInspect} className="space-y-5">
                {signingConfigs.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3.5 py-2.5 text-sm">
                    <div className="flex items-center gap-2 text-emerald-300">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>
                        已自动带入项目签名配置
                        {appliedConfigName ? ` (${appliedConfigName})` : ""}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {signingConfigs.map((cfg) => {
                        const active = appliedConfigName === cfg.name;
                        return (
                          <button
                            key={`${cfg.source}-${cfg.name}`}
                            type="button"
                            onClick={() => {
                              applySigningConfigToInspect(cfg);
                              showToast("info", `已切换为项目签名配置：${cfg.name}`);
                            }}
                            className={`rounded-lg border px-3 py-1 text-xs font-medium transition ${
                              active
                                ? "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                            }`}
                          >
                            {cfg.name}
                            <span className="ml-1 text-[11px] opacity-75">({cfg.source})</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  {...inspectDrop.dropZoneProps}
                  className={`rounded-xl border transition ${
                    inspectDrop.isOver
                      ? "border-amber-400 bg-amber-500/12 p-3 ring-2 ring-amber-400/30"
                      : inspectDrop.isDragging
                        ? "border-dashed border-slate-600 bg-slate-900/60 p-3"
                        : "border-transparent"
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="block text-sm font-medium text-slate-200">
                      证书文件路径 (.jks / .keystore)
                    </label>
                    <span className="flex items-center gap-1 text-xs text-slate-400">
                      <Upload className="h-3.5 w-3.5" />
                      支持直接拖入 .jks 文件到页面任意位置
                    </span>
                  </div>
                  <div className="flex gap-2.5">
                    <input
                      type="text"
                      value={inspectPath}
                      onChange={(e) => setInspectPath(e.target.value)}
                      placeholder="选择或直接拖入已有 JKS 证书文件"
                      className="font-mono-code h-10 flex-1 rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={handlePickInspectFile}
                      className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 text-sm font-medium text-slate-200 transition hover:bg-slate-700"
                    >
                      <FolderOpen className="h-4 w-4" />
                      选择文件
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      Keystore 密码
                    </label>
                    <div className="relative">
                      <input
                        type={showInspectPassword ? "text" : "password"}
                        value={inspectPassword}
                        onChange={(e) => setInspectPassword(e.target.value)}
                        placeholder="输入密码"
                        className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] pr-10 pl-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowInspectPassword((v) => !v)}
                        className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                      >
                        {showInspectPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-200">
                      Alias（选填）
                    </label>
                    <input
                      type="text"
                      value={inspectAlias}
                      onChange={(e) => setInspectAlias(e.target.value)}
                      placeholder="留空读取默认条目"
                      className="h-10 w-full rounded-xl border border-slate-700/80 bg-[#0b0f16] px-3.5 text-sm text-slate-100 outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={loading || !envStatus?.keytoolPath}
                    className="flex h-10 items-center gap-2 rounded-xl bg-amber-500 px-6 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="h-4.5 w-4.5 animate-spin" />
                    ) : (
                      <SearchCheck className="h-4.5 w-4.5" />
                    )}
                    读取证书指纹
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Certificate Fingerprints & Gradle Snippet */}
          {result && resultSource === tab && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: APPLE_EASE }}
              className="space-y-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                  <ShieldCheck className="h-4.5 w-4.5" />
                  <span>
                    证书信息 · {result.keyAlias || "默认"} ({result.storeType})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyMorphButton
                    copied={copiedKey === "all-fingerprints"}
                    onClick={() => copyText("all-fingerprints", buildAllFingerprintsText(result))}
                    label="一键复制 SHA-1 / SHA-256 / Hash Key"
                    copiedLabel="已复制全部指纹"
                    className="liquid-pill-active flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-white transition hover:brightness-110"
                  />
                  <button
                    type="button"
                    onClick={() => api.revealInFolder(result.filePath)}
                    className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25"
                  >
                    <FolderOpen className="h-4 w-4" />
                    定位 .jks 文件
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 text-sm">
                {[
                  { label: "SHA-1", key: "sha1", value: result.sha1 },
                  { label: "SHA-256", key: "sha256", value: result.sha256 },
                  { label: "Hash Key", key: "keyHash", value: result.keyHash },
                  { label: "MD5", key: "md5", value: result.md5 },
                ]
                  .filter((item) => Boolean(item.value))
                  .map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#080c13]/90 px-4 py-2.5"
                    >
                      <div className="min-w-0">
                        <span className="mr-3 inline-block w-18 text-xs font-semibold text-slate-400">
                          {item.label}
                        </span>
                        <span className="font-mono-code break-all text-[13px] text-slate-100 select-all">
                          {item.value}
                        </span>
                      </div>
                      <CopyMorphButton
                        copied={copiedKey === item.key}
                        onClick={() => copyText(item.key, item.value!)}
                        title={`复制 ${item.label}`}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-emerald-400"
                      />
                    </div>
                  ))}
              </div>

              {(result.owner || result.validUntil) && (
                <div className="space-y-0.5 text-xs text-slate-400">
                  {result.owner && <div>所有者：{result.owner}</div>}
                  {result.validUntil && <div>有效期至：{result.validUntil}</div>}
                </div>
              )}

              {/* Gradle signingConfigs snippet (only shown for newly generated JKS) */}
              {tab === "generate" && resultSource === "generate" && (
                <div className="rounded-xl border border-white/[0.08] bg-[#080c13]/90 p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs font-medium text-slate-300">
                        Gradle signingConfigs 模板
                      </span>
                      <div className="flex rounded-lg bg-slate-900 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setDslType("kts")}
                          className={`rounded-md px-2.5 py-0.5 transition ${
                            dslType === "kts" ? "bg-slate-700 text-white" : "text-slate-400"
                          }`}
                        >
                          Kotlin DSL
                        </button>
                        <button
                          type="button"
                          onClick={() => setDslType("groovy")}
                          className={`rounded-md px-2.5 py-0.5 transition ${
                            dslType === "groovy" ? "bg-slate-700 text-white" : "text-slate-400"
                          }`}
                        >
                          Groovy
                        </button>
                      </div>
                    </div>
                    <CopyMorphButton
                      copied={copiedKey === "gradle"}
                      onClick={() => copyText("gradle", buildGradleSnippet(result))}
                      label="复制代码"
                      copiedLabel="已复制"
                      iconClassName="h-3.5 w-3.5"
                      className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/15"
                    />
                  </div>
                  <pre className="font-mono-code overflow-x-auto text-xs leading-relaxed text-slate-300 select-all">
                    {buildGradleSnippet(result)}
                  </pre>
                </div>
              )}
            </motion.div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
