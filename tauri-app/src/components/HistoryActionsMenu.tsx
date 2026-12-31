import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DotsThree, PencilSimple, Copy, ArrowSquareOut, Scissors, Eye, FolderOpen, Trash, FilmStrip } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
import { usePresence } from "../usePresence";
import { cx } from "./ui";

export interface HistoryMenuHandle { openAt: (x: number, y: number) => void }

const MENU_WIDTH = 204;
const MENU_ESTIMATE = 276;

type MenuAction = () => void | Promise<void>;

export const HistoryActionsMenu = forwardRef<HistoryMenuHandle, {
  entry: HistoryEntry; busy: boolean;
  onExportVideo: MenuAction; conversionDisabled: boolean;
  onPreview: MenuAction; onTrim: MenuAction; onRename: MenuAction; onCopyPath: MenuAction; onReveal: MenuAction; onOpen: MenuAction; onDelete: MenuAction;
}>(function HistoryActionsMenu({ entry, busy, onPreview, onTrim, onExportVideo, conversionDisabled, onRename, onCopyPath, onReveal, onOpen, onDelete }, ref) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, side: "bottom" });
  const present = usePresence(open);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const focusLast = useRef(false);
  const anchor = useRef<{ top: number; bottom: number; side: "top" | "bottom" } | null>(null);

  const show = (last = false) => {
    const rect = trigger.current!.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom >= MENU_ESTIMATE;
    const side = below ? "bottom" : "top";
    anchor.current = { top: rect.top - 6, bottom: rect.bottom + 6, side };
    focusLast.current = last;
    setPosition({ left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)), top: Math.max(8, below ? rect.bottom + 6 : rect.top - 6 - MENU_ESTIMATE), side });
    setOpen(true);
  };
  useImperativeHandle(ref, () => ({
    openAt: (x, y) => {
      focusLast.current = false;
      const left = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
      const below = y + MENU_ESTIMATE <= window.innerHeight - 8;
      const side = below ? "bottom" : "top";
      anchor.current = { top: y, bottom: y, side };
      const top = below ? y : Math.max(8, y - MENU_ESTIMATE);
      setPosition({ left, top, side });
      setOpen(true);
    },
  }));

  useLayoutEffect(() => {
    if (!open || !menu.current || !anchor.current) return;
    const h = menu.current.offsetHeight;
    const nextTop = anchor.current.side === "top"
      ? Math.max(8, anchor.current.top - h)
      : Math.min(window.innerHeight - h - 8, anchor.current.bottom);
    setPosition((prev) => Math.abs(prev.top - nextTop) > 0.5 ? { ...prev, top: nextTop } : prev);
  }, [open]);

  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useEffect(() => {
    if (!open) return;
    const buttons = menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    buttons?.[focusLast.current ? buttons.length - 1 : 0]?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event.type === "pointerdown" && (menu.current?.contains(event.target as Node) || trigger.current?.contains(event.target as Node))) return;
      setOpen(false);
      if (event.type === "keydown") { event.preventDefault(); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close); window.addEventListener("resize", close); window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [open]);

  const items = [
    { label: "预览", Icon: Eye, action: onPreview },
    { label: "剪辑", Icon: Scissors, action: onTrim },
    { label: "导出 MP4", Icon: FilmStrip, action: onExportVideo, disabled: conversionDisabled },
    { label: "重命名", Icon: PencilSimple, action: onRename },
    { label: "复制文件路径", Icon: Copy, action: onCopyPath },
    { label: "在文件夹中显示", Icon: FolderOpen, action: onReveal },
    { label: "外部打开", Icon: ArrowSquareOut, action: onOpen },
    { label: "删除（移至回收站）", Icon: Trash, action: onDelete, danger: true },
  ];

  return <>
    <button
      ref={trigger}
      aria-label={`更多操作 ${entry.name}`}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={busy}
      onClick={() => { if (open) setOpen(false); else show(); }}
      onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); show(event.key === "ArrowUp"); } }}
      className="history-act icon">
      <DotsThree size={18} weight="bold" />
    </button>
    {present && createPortal(<div
      ref={menu}
      role="menu"
      aria-label="录制操作"
      aria-hidden={!open || undefined}
      data-state={open ? "open" : "closed"}
      data-side={position.side}
      className="history-menu fixed z-[70] w-[204px] p-1"
      style={{ top: position.top, left: position.left }}
      onKeyDown={event => {
        if (event.key === "Tab") { setOpen(false); trigger.current?.focus(); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(menu.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>{items.map(({ label, Icon, action, danger, disabled }, index) => <div key={label}>
        {danger && index > 0 && <div className="my-1 h-px bg-[var(--border-divider)]" />}
        <button
          role="menuitem"
          disabled={disabled}
          tabIndex={open ? 0 : -1}
          onClick={() => { setOpen(false); trigger.current?.focus(); void action(); }}
          className={cx("history-menu-item flex w-full items-center gap-2.5 px-2.5 py-2 text-left text-xs", danger && "is-danger")}>
          <Icon size={15} />{label}</button>
      </div>)}</div>, document.body)}
  </>;
});
