import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  X,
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
  SPRING_GENTLE,
  SPRING_SNAPPY,
  SpringSwitch,
} from "./ui/MotionPrimitives";
import type { JksInfoResult, ProjectSigningConfig } from "../types";

type ActiveTab = "generate" | "inspect";
type DslType = "kts" | "groovy";

export function KeystoreModal() {
  const {
    jksModalOpen,
    setJksModalOpen,
    setEnvModalOpen,
    envStatus,
    currentProject,
    selectedModule,
    showToast,
  } = useAppStore();

  const [tab, setTab] = useState<ActiveTab>("generate");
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

  // Close on Escape key
  useEffect(() => {
    if (!jksModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) setJksModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [jksModalOpen, loading, setJksModalOpen]);

  // Auto-detect project signing configs when modal opens
  useEffect(() => {
    if (!jksModalOpen || !currentProject) {
      if (!currentProject) {
        setSigningConfigs([]);
        setAppliedConfigName(null);
      }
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
  }, [jksModalOpen, currentProject, selectedModule, applySigningConfigToInspect]);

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
    enabled: jksModalOpen && tab === "generate",
    priority: 20,
    fallback: true,
  });

  const inspectDrop = useDropZone("jks-inspect-path", handleDropInspectFile, {
    enabled: jksModalOpen && tab === "inspect",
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
      setOutputPath(selected.endsWith(".jks") || selected.endsWith(".keystore") ? selected : `${selected}.jks`);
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
    <AnimatePresence>
      {jksModalOpen && (
        <motion.div
          key="jks-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: APPLE_EASE }}
          onClick={() => {
            if (!loading) setJksModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
        >
          <motion.div
            key="jks-modal-card"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={SPRING_GENTLE}
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/12 text-sm"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-5 w-5 text-amber-400" />
                <h3 className="text-base font-semibold text-slate-100">Android 签名证书工具 (JKS)</h3>
              </div>
              <button
                onClick={() => setJksModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            {/* Tabs with Motion shared sliding indicator */}
            <div className="flex border-b border-white/[0.07] bg-black/20 px-5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setTab("generate");
                  setErrorMsg(null);
                }}
                className={`relative flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition ${
                  tab === "generate" ? "text-amber-300" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                生成新 JKS 证书
                {tab === "generate" && (
                  <motion.span
                    layoutId="jks-tab-underline"
                    transition={SPRING_SNAPPY}
                    className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-amber-400"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("inspect");
                  setErrorMsg(null);
                }}
                className={`relative flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition ${
                  tab === "inspect" ? "text-amber-300" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <SearchCheck className="h-4 w-4" />
                查看已有 JKS 指纹
                {tab === "inspect" && (
                  <motion.span
                    layoutId="jks-tab-underline"
                    transition={SPRING_SNAPPY}
                    className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-amber-400"
                  />
                )}
              </button>
            </div>

        {/* Content */}
        <div className="space-y-4 overflow-y-auto p-5">
          {!envStatus?.keytoolPath && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <span>
                未检测到 JDK 内置的 <code>keytool</code>，请先配置或一键下载便携 JDK。
              </span>
              <button
                type="button"
                onClick={() => {
                  setJksModalOpen(false);
                  setEnvModalOpen(true);
                }}
                className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
              >
                前往一键下载 JDK
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {tab === "generate" ? (
            <form onSubmit={handleGenerate} className="space-y-4">
              {signingConfigs.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs">
                  <div className="flex items-center gap-1.5 text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>检测到当前项目签名配置，可一键带入别名与密码：</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {signingConfigs.map((cfg) => (
                      <button
                        key={`${cfg.source}-${cfg.name}`}
                        type="button"
                        onClick={() => applySigningConfigToGenerate(cfg)}
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25"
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
                className={`rounded-lg border transition ${
                  saveDrop.isOver
                    ? "border-amber-400 bg-amber-500/12 p-2.5 ring-2 ring-amber-400/30"
                    : saveDrop.isDragging
                      ? "border-dashed border-slate-600 bg-slate-900/60 p-2.5"
                      : "border-transparent"
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-300">
                    JKS 保存路径 <span className="text-rose-400">*</span>
                  </label>
                  <span className="flex items-center gap-1 text-[10px] text-slate-500">
                    <Upload className="h-3 w-3" />
                    可拖入目标文件夹或 .jks 文件
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={outputPath}
                    onChange={(e) => setOutputPath(e.target.value)}
                    placeholder="选择或直接拖入文件夹 / .jks 文件"
                    className="font-mono-code h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 placeholder-slate-600 outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={handlePickSavePath}
                    className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    选择路径
                  </button>
                </div>
              </div>

              {/* Passwords & Alias */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Keystore 密码（≥ 6 位）<span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showPasswords ? "text" : "password"}
                      value={storePassword}
                      onChange={(e) => setStorePassword(e.target.value)}
                      placeholder="请输入密码"
                      className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] pr-9 pl-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                    >
                      {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    确认 Keystore 密码 <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type={showPasswords ? "text" : "password"}
                    value={confirmStorePassword}
                    onChange={(e) => setConfirmStorePassword(e.target.value)}
                    placeholder="再次输入密码"
                    className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Key Alias (别名) <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={keyAlias}
                    onChange={(e) => setKeyAlias(e.target.value)}
                    placeholder="key0"
                    className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">有效期（年）</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={validityYears}
                    onChange={(e) => setValidityYears(Number(e.target.value) || 25)}
                    className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">格式</label>
                    <select
                      value={storeType}
                      onChange={(e) => {
                        const next = e.target.value as "JKS" | "PKCS12";
                        setStoreType(next);
                        if (next === "PKCS12") setSamePassword(true);
                      }}
                      className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-2 text-xs text-slate-200 outline-none focus:border-amber-400"
                    >
                      <option value="JKS">JKS</option>
                      <option value="PKCS12">PKCS12</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">RSA 位数</label>
                    <select
                      value={keySize}
                      onChange={(e) => setKeySize(Number(e.target.value))}
                      className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-2 text-xs text-slate-200 outline-none focus:border-amber-400"
                    >
                      <option value={2048}>2048</option>
                      <option value={4096}>4096</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Same Key Password toggle */}
              <div className="flex flex-wrap items-center gap-5">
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
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    独立 Key 密码（≥ 6 位）
                  </label>
                  <input
                    type={showPasswords ? "text" : "password"}
                    value={keyPassword}
                    onChange={(e) => setKeyPassword(e.target.value)}
                    placeholder="请输入 Key 密码"
                    className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                </div>
              )}

              {/* Certificate DN */}
              <div className="rounded-lg border border-slate-800 bg-[#0b0f16]/70 p-3.5">
                <div className="mb-2.5 text-xs font-medium text-slate-300">
                  证书主体信息（选填，至少填一项即可）
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                  <input
                    type="text"
                    value={cn}
                    onChange={(e) => setCn(e.target.value)}
                    placeholder="姓名 / 应用名 (CN)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={ou}
                    onChange={(e) => setOu(e.target.value)}
                    placeholder="部门 / 团队 (OU)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={o}
                    onChange={(e) => setO(e.target.value)}
                    placeholder="公司 / 组织 (O)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={l}
                    onChange={(e) => setL(e.target.value)}
                    placeholder="城市 (L)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={st}
                    onChange={(e) => setSt(e.target.value)}
                    placeholder="省份 / 州 (ST)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                  <input
                    type="text"
                    value={c}
                    onChange={(e) => setC(e.target.value)}
                    placeholder="国家代码 (如 CN)"
                    className="h-8 rounded-md border border-slate-800 bg-[#101620] px-2.5 text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={loading || !envStatus?.keytoolPath}
                  className="flex h-9 items-center gap-2 rounded-lg bg-amber-500 px-5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  {loading ? "正在生成..." : "生成 JKS 证书"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleInspect} className="space-y-3.5">
              {signingConfigs.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs">
                  <div className="flex items-center gap-1.5 text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      已自动带入项目签名配置
                      {appliedConfigName ? ` (${appliedConfigName})` : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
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
                          className={`rounded-md border px-2.5 py-0.5 text-[11px] font-medium transition ${
                            active
                              ? "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                              : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                          }`}
                        >
                          {cfg.name}
                          <span className="ml-1 text-[10px] opacity-75">({cfg.source})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div
                {...inspectDrop.dropZoneProps}
                className={`rounded-lg border transition ${
                  inspectDrop.isOver
                    ? "border-amber-400 bg-amber-500/12 p-2.5 ring-2 ring-amber-400/30"
                    : inspectDrop.isDragging
                      ? "border-dashed border-slate-600 bg-slate-900/60 p-2.5"
                      : "border-transparent"
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-300">
                    证书文件路径 (.jks / .keystore)
                  </label>
                  <span className="flex items-center gap-1 text-[10px] text-slate-500">
                    <Upload className="h-3 w-3" />
                    支持直接拖入 .jks 文件
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={inspectPath}
                    onChange={(e) => setInspectPath(e.target.value)}
                    placeholder="选择或直接拖入已有 JKS 证书文件"
                    className="font-mono-code h-9 flex-1 rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={handlePickInspectFile}
                    className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    选择文件
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Keystore 密码
                  </label>
                  <div className="relative">
                    <input
                      type={showInspectPassword ? "text" : "password"}
                      value={inspectPassword}
                      onChange={(e) => setInspectPassword(e.target.value)}
                      placeholder="输入密码"
                      className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] pr-9 pl-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInspectPassword((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                    >
                      {showInspectPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Alias（选填）
                  </label>
                  <input
                    type="text"
                    value={inspectAlias}
                    onChange={(e) => setInspectAlias(e.target.value)}
                    placeholder="留空读取默认条目"
                    className="h-9 w-full rounded-lg border border-slate-700/80 bg-[#0b0f16] px-3 text-xs text-slate-200 outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={loading || !envStatus?.keytoolPath}
                  className="flex h-9 items-center gap-2 rounded-lg bg-amber-500 px-5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <SearchCheck className="h-4 w-4" />
                  )}
                  读取证书指纹
                </button>
              </div>
            </form>
          )}

          {/* Certificate Fingerprints & Gradle Snippet */}
          {result && resultSource === tab && (
            <div className="space-y-3 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    证书信息 · {result.keyAlias || "默认"} ({result.storeType})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <CopyMorphButton
                    copied={copiedKey === "all-fingerprints"}
                    onClick={() => copyText("all-fingerprints", buildAllFingerprintsText(result))}
                    label="一键复制 SHA-1 / SHA-256 / Hash Key"
                    copiedLabel="已复制全部指纹"
                    className="liquid-pill-active flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-white transition hover:brightness-110"
                  />
                  <button
                    type="button"
                    onClick={() => api.revealInFolder(result.filePath)}
                    className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    定位 .jks 文件
                  </button>
                </div>
              </div>

              <div className="space-y-2 text-sm">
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
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#080c13]/90 px-3.5 py-2"
                    >
                      <div className="min-w-0">
                        <span className="mr-2.5 text-xs font-semibold text-slate-400">{item.label}</span>
                        <span className="font-mono-code break-all text-[13px] text-slate-100 select-all">
                          {item.value}
                        </span>
                      </div>
                      <CopyMorphButton
                        copied={copiedKey === item.key}
                        onClick={() => copyText(item.key, item.value!)}
                        title={`复制 ${item.label}`}
                        className="shrink-0 rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-emerald-400"
                      />
                    </div>
                  ))}
              </div>

              {(result.owner || result.validUntil) && (
                <div className="text-[11px] text-slate-400">
                  {result.owner && <div>所有者：{result.owner}</div>}
                  {result.validUntil && <div>有效期至：{result.validUntil}</div>}
                </div>
              )}

              {/* Gradle signingConfigs snippet (only shown for newly generated JKS) */}
              {tab === "generate" && resultSource === "generate" && (
                <div className="rounded-lg border border-white/[0.08] bg-[#080c13]/90 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-medium text-slate-300">
                        Gradle signingConfigs 模板
                      </span>
                      <div className="flex rounded-md bg-slate-900 p-0.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setDslType("kts")}
                          className={`rounded px-2 py-0.5 transition ${
                            dslType === "kts" ? "bg-slate-700 text-white" : "text-slate-400"
                          }`}
                        >
                          Kotlin DSL
                        </button>
                        <button
                          type="button"
                          onClick={() => setDslType("groovy")}
                          className={`rounded px-2 py-0.5 transition ${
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
                      iconClassName="h-3 w-3"
                      className="flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] text-slate-200 transition hover:bg-white/15"
                    />
                  </div>
                  <pre className="font-mono-code overflow-x-auto text-[11px] leading-relaxed text-slate-300 select-all">
                    {buildGradleSnippet(result)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
