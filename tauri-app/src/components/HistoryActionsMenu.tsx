import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DotsThree, PencilSimple, Copy, ArrowSquareOut, Scissors, Eye, FolderOpen, Trash } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
import { usePresence } from "../usePresence";
import { cx } from "./ui";

export interface HistoryMenuHandle { openAt: (x: number, y: number) => void }

const MENU_WIDTH = 204;
const MENU_ESTIMATE = 292;

type MenuAction = () => void | Promise<void>;

export const HistoryActionsMenu = forwardRef<HistoryMenuHandle, {
  entry: HistoryEntry; busy: boolean;
  onPreview: MenuAction; onTrim: MenuAction; onRename: MenuAction; onCopyPath: MenuAction; onReveal: MenuAction; onOpen: MenuAction; onDelete: MenuAction;
}>(function HistoryActionsMenu({ entry, busy, onPreview, onTrim, onRename, onCopyPath, onReveal, onOpen, onDelete }, ref) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, side: "bottom" });
  const present = usePresence(open);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const focusLast = useRef(false);

  const show = (last = false) => {
    const rect = trigger.current!.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom >= MENU_ESTIMATE;
    focusLast.current = last;
    setPosition({ left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)), top: Math.max(8, below ? rect.bottom + 6 : rect.top - MENU_ESTIMATE), side: below ? "bottom" : "top" });
    setOpen(true);
  };
  useImperativeHandle(ref, () => ({
    openAt: (x, y) => {
      focusLast.current = false;
      const left = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
      const top = y + MENU_ESTIMATE <= window.innerHeight - 8 ? y : Math.max(8, y - MENU_ESTIMATE);
      setPosition({ left, top, side: "bottom" });
      setOpen(true);
    },
  }));

  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useEffect(() => {
    if (!open) return;
    const buttons = menu.current?.querySelectorAll<HTMLButtonElement>("button");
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
      className="history-menu-trigger grid h-8 w-8 place-items-center rounded-lg text-slate-500">
      <DotsThree size={21} weight="bold" />
    </button>
    {present && createPortal(<div
      ref={menu}
      role="menu"
      aria-label="录制操作"
      aria-hidden={!open || undefined}
      data-state={open ? "open" : "closed"}
      data-side={position.side}
      className="history-menu fixed z-[70] w-[204px] p-1.5"
      style={{ top: position.top, left: position.left }}
      onKeyDown={event => {
        if (event.key === "Tab") { setOpen(false); trigger.current?.focus(); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(menu.current!.querySelectorAll<HTMLButtonElement>("button"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>{items.map(({ label, Icon, action, danger }, index) => <div key={label}>
        {danger && index > 0 && <div className="my-1 h-px bg-slate-100" />}
        <button
          role="menuitem"
          tabIndex={open ? 0 : -1}
          onClick={() => { setOpen(false); trigger.current?.focus(); void action(); }}
          className={cx("history-menu-item flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs", danger && "text-red-600")}>
          <Icon size={16} />{label}</button>
      </div>)}</div>, document.body)}
  </>;
});
