import type { ReactNode } from "react";
import type { AppStatus } from "../types";

export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cx(
        "flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm",
        className,
      )}
    >
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-slate-900">{title}</h2>}
            {subtitle && <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={cx("min-h-0 flex-1 p-6", bodyClassName)}>{children}</div>
    </section>
  );
}

const STATUS_META: Record<AppStatus, { label: string; pill: string; dot: string }> = {
  idle: { label: "待机", pill: "border-slate-200 bg-white text-slate-600", dot: "bg-slate-400" },
  recording: {
    label: "录制中",
    pill: "border-red-200 bg-red-50 text-red-700",
    dot: "bg-red-500",
  },
  paused: {
    label: "已暂停",
    pill: "border-amber-200 bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
  saving: { label: "保存中", pill: "border-blue-200 bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  done: {
    label: "已完成",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  error: { label: "出错", pill: "border-red-200 bg-red-50 text-red-700", dot: "bg-red-500" },
};

export function StatusPill({ status }: { status: AppStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cx(
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-150",
        meta.pill,
      )}
    >
      <span className={cx("h-2 w-2 rounded-full", meta.dot)} />
      {meta.label}
    </span>
  );
}

export function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "grid h-8 w-8 place-items-center rounded-lg border border-transparent text-slate-500 transition-colors duration-150",
        danger
          ? "hover:border-red-200 hover:bg-red-50 hover:text-red-600"
          : "hover:border-slate-200 hover:bg-slate-50 hover:text-slate-800",
        disabled && "cursor-not-allowed opacity-40 hover:border-transparent hover:bg-transparent",
      )}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (next: T) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cx(
        "inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5",
        disabled && "opacity-50",
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cx(
              "min-w-[52px] rounded-md px-3 py-1.5 text-sm transition-colors duration-150",
              active ? "bg-white font-medium text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-900",
              disabled && "cursor-not-allowed",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
