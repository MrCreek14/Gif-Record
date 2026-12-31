import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import type { AppPreferences } from "../types";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onClose); dismiss.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); dismiss.current(); }
      if (event.key !== "Tab") return;
      event.stopImmediatePropagation();
      const items = dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled)");
      if (!items?.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keydown, true);
    return () => { document.removeEventListener("keydown", keydown, true); previous?.focus(); };
  }, []);
  return <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[rgba(20,28,45,.32)] p-6" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="w-full max-w-md overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-main)] shadow-[0_24px_60px_rgba(20,28,45,.24),0_4px_16px_rgba(20,28,45,.10)] outline-none">
      <div className="flex items-center justify-between border-b border-[var(--border-divider)] bg-[var(--surface-chrome)] px-5 py-3">
        <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">{title}</h2>
        <button type="button" aria-label={`关闭${title}`} onClick={onClose} className="icon-btn h-7 w-7"><X size={15} /></button>
      </div>
      {children}
    </div>
  </div>;
}

export function SettingsDialog({ preferences, onSave, onClose }: { preferences: AppPreferences; onSave: (value: AppPreferences) => Promise<void>; onClose: () => void }) {
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const save = async (value: AppPreferences) => {
    if (saving.current) return;
    saving.current = true;
    const timer = window.setTimeout(() => setPending(true), 180);
    setError(null);
    try { await onSave(value); } catch (reason) { setError(String(reason)); } finally { window.clearTimeout(timer); saving.current = false; setPending(false); }
  };
  return <Modal title="设置" onClose={() => { if (!saving.current && !pending) onClose(); }}>
    <div className="space-y-4 px-5 py-4 text-[13px]">
      <label className="flex cursor-pointer items-center justify-between gap-5">
        <span>
          <span className="font-medium text-[var(--text-primary)]">最小化到托盘</span>
          <span className="mt-0.5 block text-xs leading-5 text-[var(--text-tertiary)]">点击最小化时隐藏到托盘，左键单击托盘图标恢复。</span>
        </span>
        <input type="checkbox" className="sr-only" checked={preferences.minimizeToTray} disabled={pending} onChange={event => void save({ ...preferences, minimizeToTray: event.target.checked })} />
        <span aria-hidden className={`toggle ${preferences.minimizeToTray ? "is-on" : ""} ${pending ? "is-disabled" : ""}`} />
      </label>
      <div className="h-px bg-[var(--border-divider)]" />
      <label className="flex cursor-pointer items-center justify-between gap-5">
        <span>
          <span className="font-medium text-[var(--text-primary)]">开机自启</span>
          <span className="mt-0.5 block text-xs leading-5 text-[var(--text-tertiary)]">登录 Windows 后自动启动 GIF录制。</span>
        </span>
        <input type="checkbox" className="sr-only" checked={preferences.launchAtLogin} disabled={pending} onChange={event => void save({ ...preferences, launchAtLogin: event.target.checked })} />
        <span aria-hidden className={`toggle ${preferences.launchAtLogin ? "is-on" : ""} ${pending ? "is-disabled" : ""}`} />
      </label>
      <div className="h-px bg-[var(--border-divider)]" />
      <label className="flex items-center justify-between gap-4">
        <span className="font-medium text-[var(--text-primary)]">关闭主窗口时</span>
        <select aria-label="关闭主窗口时" className="app-select app-select-compact min-w-[136px]" value={preferences.closeAction} disabled={pending} onChange={event => void save({ ...preferences, closeAction: event.target.value as AppPreferences["closeAction"] })}>
          <option value="ask">每次询问</option><option value="exit">直接退出</option><option value="tray">最小化到托盘</option>
        </select>
      </label>
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
    </div>
    <p className="border-t border-[var(--border-divider)] bg-[var(--surface-sidebar)] px-5 py-2.5 text-[11px] text-[var(--text-tertiary)]">{pending ? "正在保存…" : "设置自动保存"}</p>
  </Modal>;
}

export function CloseDialog({ onChoose, recording }: { onChoose: (action: "exit" | "tray" | null, remember: boolean) => Promise<void>; recording: boolean }) {
  const [remember, setRemember] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const choose = async (action: "exit" | "tray" | null) => {
    if (pending) return;
    setPending(true); setError(null);
    try { await onChoose(action, action !== null && remember); } catch (reason) { setError(String(reason)); } finally { setPending(false); }
  };
  return <Modal title="关闭 GIF录制" onClose={() => void choose(null)}>
    <div className="px-5 py-4 text-[13px] text-[var(--text-primary)]">
      <p>要退出程序，还是最小化到托盘？</p>
      <p className="mt-1.5 text-xs leading-5 text-[var(--text-tertiary)]">{recording ? "退出会停止录制并保存；最小化到托盘会保持当前录制。" : "最小化到托盘后，仍可通过托盘或快捷键操作。"}</p>
      <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]"><input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={remember} disabled={pending} onChange={event => setRemember(event.target.checked)} />记住我的选择</label>
      {error && <p role="alert" className="mt-3 text-xs text-[var(--danger)]">{error}</p>}
    </div>
    <div className="flex justify-end gap-2 border-t border-[var(--border-divider)] bg-[var(--surface-sidebar)] px-5 py-3 text-xs">
      <button type="button" disabled={pending} onClick={() => void choose(null)} className="secondary-button">取消</button>
      <button type="button" disabled={pending} onClick={() => void choose("exit")} className="secondary-button">退出程序</button>
      <button type="button" disabled={pending} onClick={() => void choose("tray")} className="primary-button">最小化到托盘</button>
    </div>
  </Modal>;
}
