import { AnimatePresence, motion } from "motion/react";
import { Check, Copy } from "lucide-react";

export const APPLE_EASE = [0.22, 1, 0.36, 1] as const;

export const SPRING_SNAPPY = {
  type: "spring" as const,
  stiffness: 460,
  damping: 32,
  mass: 0.75,
};

export const SPRING_GENTLE = {
  type: "spring" as const,
  stiffness: 320,
  damping: 30,
  mass: 0.9,
};

interface SpringSwitchProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  accent?: "emerald" | "amber" | "rose";
  className?: string;
}

/** Animate UI-inspired tactile spring toggle switch */
export function SpringSwitch({
  checked,
  disabled = false,
  onChange,
  label,
  accent = "emerald",
  className = "",
}: SpringSwitchProps) {
  const activeBg =
    accent === "amber"
      ? "bg-amber-500"
      : accent === "rose"
        ? "bg-rose-500"
        : "bg-emerald-500";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`group inline-flex cursor-pointer items-center gap-2 select-none disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <span
        className={`relative inline-flex h-[21px] w-[38px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 ${
          checked
            ? `${activeBg} shadow-[inset_0_1px_1px_rgba(255,255,255,0.28)]`
            : "bg-slate-700/80 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] group-hover:bg-slate-600/80"
        }`}
      >
        <motion.span
          layout
          transition={SPRING_SNAPPY}
          className={`h-[17px] w-[17px] rounded-full bg-white shadow-sm ${
            checked ? "ml-auto" : "ml-0"
          }`}
        />
      </span>
      {label && <span className="text-[13px] text-slate-200">{label}</span>}
    </button>
  );
}

interface CopyMorphButtonProps {
  copied: boolean;
  onClick: () => void;
  label?: string;
  copiedLabel?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
  iconClassName?: string;
}

/** Magic UI-inspired copy button with crisp spring icon morph */
export function CopyMorphButton({
  copied,
  onClick,
  label,
  copiedLabel = "已复制",
  title = "复制",
  disabled = false,
  className = "",
  iconClassName = "h-4 w-4",
}: CopyMorphButtonProps) {
  return (
    <motion.button
      type="button"
      title={title}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.94 }}
      onClick={onClick}
      className={className}
    >
      <span className="relative inline-flex items-center justify-center">
        <AnimatePresence mode="wait" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={{ scale: 0.5, opacity: 0, rotate: -25 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              exit={{ scale: 0.5, opacity: 0, rotate: 20 }}
              transition={SPRING_SNAPPY}
              className="inline-flex"
            >
              <Check className={`${iconClassName} text-emerald-400`} />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.6, opacity: 0 }}
              transition={SPRING_SNAPPY}
              className="inline-flex"
            >
              <Copy className={iconClassName} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {label && <span>{copied ? copiedLabel : label}</span>}
    </motion.button>
  );
}
