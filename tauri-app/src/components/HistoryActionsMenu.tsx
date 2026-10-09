import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DotsThree, PencilSimple, Copy, ArrowSquareOut } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
import { usePresence } from "../usePresence";

export function HistoryActionsMenu({ entry, busy, onRename, onCopyPath, onOpen }: { entry: HistoryEntry; busy: boolean; onRename: () => Promise<void>; onCopyPath: () => Promise<void>; onOpen: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, side: "bottom" });
  const present = usePresence(open);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const focusLast = useRef(false);
  const show = (last = false) => {
    const rect = trigger.current!.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom >= 136;
    focusLast.current = last;
    setPosition({ left: Math.max(8, Math.min(rect.right - 196, window.innerWidth - 204)), top: Math.max(8, below ? rect.bottom + 6 : rect.top - 128), side: below ? "bottom" : "top" });
    setOpen(true);
  };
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
      className="history-menu fixed z-[70] w-[196px] p-1.5"
      style={{ top: position.top, left: position.left }}
      onKeyDown={event => {
        if (event.key === "Tab") { setOpen(false); trigger.current?.focus(); return; }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(menu.current!.querySelectorAll<HTMLButtonElement>("button"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}>{[{ label: "重命名", Icon: PencilSimple, action: onRename }, { label: "复制文件路径", Icon: Copy, action: onCopyPath }, { label: "外部打开", Icon: ArrowSquareOut, action: onOpen }].map(({ label, Icon, action }) => <button
        key={label}
        role="menuitem"
        tabIndex={open ? 0 : -1}
        onClick={() => { setOpen(false); trigger.current?.focus(); void action(); }}
        className="history-menu-item flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-xs">
        <Icon size={16} />{label}</button>)}</div>, document.body)}</>;
}
