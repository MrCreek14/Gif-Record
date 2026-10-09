import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DotsThree, PencilSimple, Copy, ArrowSquareOut } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
export function HistoryActionsMenu({ entry, busy, onRename, onCopyPath, onOpen }: { entry: HistoryEntry; busy: boolean; onRename: () => Promise<void>; onCopyPath: () => Promise<void>; onOpen: () => Promise<void> }) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!position) return;
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const close = (event: Event) => { if (event instanceof KeyboardEvent && event.key !== "Escape") return; if (event.type === "pointerdown" && (menu.current?.contains(event.target as Node) || trigger.current?.contains(event.target as Node))) return; setPosition(null); if (event.type === "keydown") trigger.current?.focus(); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close); window.addEventListener("resize", close); window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [position]);
  return <>
    <button
      ref={trigger}
      aria-label={`更多操作 ${entry.name}`}
      aria-haspopup="menu"
      aria-expanded={!!position}
      disabled={busy}
      onClick={() => { if (position) { setPosition(null); return; } const rect = trigger.current!.getBoundingClientRect(); setPosition({ left: Math.max(8, Math.min(rect.right - 180, window.innerWidth - 188)), top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 140)) }); }}
      className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800">
      <DotsThree size={21} weight="bold" />
    </button>
    {position && createPortal(<div
      ref={menu}
      role="menu"
      aria-label="录制操作"
      className="fixed z-[70] w-[180px] rounded-xl border border-slate-200 bg-white p-1.5 shadow-md"
      style={position}>{[{ label: "重命名", Icon: PencilSimple, action: onRename }, { label: "复制文件路径", Icon: Copy, action: onCopyPath }, { label: "外部打开", Icon: ArrowSquareOut, action: onOpen }].map(({ label, Icon, action }) => <button
        key={label}
        role="menuitem"
        onClick={() => { setPosition(null); void action(); }}
        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
        <Icon size={16} />{label}</button>)}</div>, document.body)}</>;
}
