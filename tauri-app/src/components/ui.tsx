import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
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
        "flex min-h-0 flex-col rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-main)]",
        className,
      )}
    >
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-divider)] px-5 py-3.5">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">{title}</h2>}
            {subtitle && <p className="mt-0.5 truncate text-xs text-[var(--text-tertiary)]">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={cx("min-h-0 flex-1 p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

const STATUS_META: Record<AppStatus, { label: string; pill: string; dot: string }> = {
  idle: { label: "待机", pill: "border-[var(--border-subtle)] bg-white/80 text-[var(--text-secondary)]", dot: "bg-[var(--text-disabled)]" },
  recording: {
    label: "录制中",
    pill: "border-[#F1C5C6] bg-[#FCEDED] text-[#C8373C]",
    dot: "bg-[#E5484D]",
  },
  paused: {
    label: "已暂停",
    pill: "border-[#E9D7B2] bg-[#FCF7EC] text-[#B7791F]",
    dot: "bg-[#D69E2E]",
  },
  saving: { label: "保存中", pill: "border-[#C7D5F6] bg-[#ECF1FD] text-[#2E5BD8]", dot: "bg-[#2E5BD8]" },
  done: {
    label: "已完成",
    pill: "border-[var(--border-subtle)] bg-white/80 text-[var(--text-secondary)]",
    dot: "bg-[#2F9468]",
  },
  error: { label: "出错", pill: "border-[#F1C5C6] bg-[#FCEDED] text-[#C8373C]", dot: "bg-[#C8373C]" },
};

export function StatusPill({ status }: { status: AppStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors duration-150",
        meta.pill,
      )}
    >
      <span className={cx("h-1.5 w-1.5 rounded-full", meta.dot)} />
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
        "grid h-7 w-7 place-items-center rounded-[6px] border border-transparent text-[var(--text-secondary)] transition-colors duration-150",
        danger
          ? "text-[var(--text-disabled)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
          : "hover:bg-[var(--surface-control)] hover:text-[var(--text-primary)] hover:shadow-[var(--shadow-control)]",
        disabled && "cursor-not-allowed opacity-40 hover:bg-transparent hover:shadow-none",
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
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, ready: false });

  useLayoutEffect(() => {
    if (!open) {
      setPos((current) => (current.ready ? { top: 0, left: 0, ready: false } : current));
      return;
    }
    const anchor = anchorRef.current;
    const tipEl = tipRef.current;
    if (!anchor || !tipEl) return;
    const rect = anchor.getBoundingClientRect();
    const tip = tipEl.getBoundingClientRect();
    const side = tooltipPlacement(rect, { top: 0, bottom: window.innerHeight }, tip.height, 8);
    const top =
      side === "top"
        ? Math.max(8, rect.top - tip.height - 8)
        : Math.min(window.innerHeight - tip.height - 8, rect.bottom + 8);
    const rawLeft = align === "right" ? rect.right - tip.width : rect.left;
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - tip.width - 8));
    setPos({ top, left, ready: true });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const hide = () => setOpen(false);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  return (
    <span
      ref={anchorRef}
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className={cx("relative inline-flex", className)}
    >
      <button
        type="button"
        aria-label={label}
        onClick={(event) => event.preventDefault()}
        className="grid h-[15px] w-[15px] cursor-help place-items-center rounded-full border-0 text-[10px] font-semibold leading-none text-[var(--text-tertiary)] shadow-[0_0_0_1px_var(--border-control)] transition-colors duration-150 hover:text-[var(--accent)] hover:shadow-[0_0_0_1px_var(--accent-border)] focus-visible:text-[var(--accent)]"
      >
        ?
      </button>
      {open &&
        createPortal(
          <span
            ref={tipRef}
            role="tooltip"
            className="pointer-events-none fixed z-[90] w-max max-w-[230px] rounded-[8px] border border-[var(--border-subtle)] bg-white px-3 py-2 text-left text-[11px] font-normal leading-[1.5] text-[var(--text-secondary)] shadow-[var(--shadow-popover)]"
            style={{ top: pos.top, left: pos.left, visibility: pos.ready ? "visible" : "hidden" }}
          >
            {children}
          </span>,
          document.body,
        )}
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
        "inline-flex rounded-[8px] bg-[var(--surface-subtle)] p-[3px]",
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
              "min-w-[52px] rounded-[6px] px-3 py-1 text-xs transition-colors duration-150",
              active ? "bg-white font-semibold text-[var(--text-primary)] shadow-[var(--shadow-raised)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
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
