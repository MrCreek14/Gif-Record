import { useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AppStatus } from "../types";
import { tooltipPlacement } from "../tooltip";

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
    pill: "border-slate-200 bg-slate-100 text-slate-700",
    dot: "bg-slate-500",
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

export function Hint({
  label,
  children,
  align = "left",
  className,
}: {
  label: string;
  children: ReactNode;
  align?: "left" | "right";
  className?: string;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [placement, setPlacement] = useState<"top" | "bottom">("bottom");

  const chooseSide = () => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    let bounds = { top: 0, bottom: window.innerHeight };
    for (let node = anchor.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowY !== "visible") {
        const box = node.getBoundingClientRect();
        bounds = { top: box.top, bottom: box.bottom };
        break;
      }
    }
    setPlacement(tooltipPlacement(rect, bounds, tipRef.current?.offsetHeight ?? 0));
  };

  return (
    <span
      ref={anchorRef}
      onPointerEnter={chooseSide}
      onFocus={chooseSide}
      className={cx("group relative inline-flex", className)}
    >
      <button
        type="button"
        aria-label={label}
        onClick={(event) => event.preventDefault()}
        className="grid h-4 w-4 place-items-center rounded-full border border-slate-300 text-[10px] font-bold leading-none text-slate-400 transition-colors duration-150 hover:border-slate-400 hover:text-slate-600 focus-visible:border-blue-500 focus-visible:text-blue-600"
      >
        ?
      </button>
      <span
        ref={tipRef}
        role="tooltip"
        className={cx(
          "pointer-events-none invisible absolute z-30 w-max max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-normal leading-5 text-slate-500 shadow-lg group-hover:visible group-focus-within:visible",
          placement === "top" ? "bottom-full mb-2" : "top-full mt-2",
          align === "right" ? "right-0" : "left-0",
        )}
      >
        {children}
      </span>
    </span>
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
