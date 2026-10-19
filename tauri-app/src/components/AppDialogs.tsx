import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import type { AppPreferences } from "../types";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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
  return <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/25 p-6" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl outline-none">
      <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <button type="button" aria-label={`关闭${title}`} onClick={onClose} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-100"><X size={16} /></button>
      </div>
      {children}
    </div>
  </div>;
}

export function SettingsDialog({ preferences, onSave, onClose }: { preferences: AppPreferences; onSave: (value: AppPreferences) => Promise<void>; onClose: () => void }) {
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null);
  const save = async (value: AppPreferences) => {
    setPending(true); setError(null);
    try { await onSave(value); } catch (reason) { setError(String(reason)); } finally { setPending(false); }
  };
  return <Modal title="设置" onClose={() => { if (!pending) onClose(); }}>
    <div className="space-y-5 px-6 py-5 text-sm">
      <label className="flex cursor-pointer items-start justify-between gap-5">
        <span><span className="font-medium text-slate-800">最小化到托盘</span><span className="mt-1 block text-xs leading-5 text-slate-500">点击最小化时隐藏到托盘，左键单击托盘图标恢复。</span></span>
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-blue-600" checked={preferences.minimizeToTray} disabled={pending} onChange={event => void save({ ...preferences, minimizeToTray: event.target.checked })} />
      </label>
      <label className="flex cursor-pointer items-start justify-between gap-5">
        <span><span className="font-medium text-slate-800">开机自启</span><span className="mt-1 block text-xs leading-5 text-slate-500">登录 Windows 后自动启动 GIF录制。</span></span>
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-blue-600" checked={preferences.launchAtLogin} disabled={pending} onChange={event => void save({ ...preferences, launchAtLogin: event.target.checked })} />
      </label>
      <label className="block"><span className="font-medium text-slate-800">关闭主窗口时</span>
        <select aria-label="关闭主窗口时" className="app-select mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={preferences.closeAction} disabled={pending} onChange={event => void save({ ...preferences, closeAction: event.target.value as AppPreferences["closeAction"] })}>
          <option value="ask">每次询问</option><option value="exit">直接退出</option><option value="tray">最小化到托盘</option>
        </select>
      </label>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
    <p className="border-t border-slate-100 px-6 py-3 text-xs text-slate-500">{pending ? "正在保存…" : "设置自动保存"}</p>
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
    <div className="px-6 py-5 text-sm text-slate-700">
      <p>要退出程序，还是最小化到托盘？</p>
      <p className="mt-2 text-xs leading-5 text-slate-500">{recording ? "退出会停止录制并保存；最小化到托盘会保持当前录制。" : "最小化到托盘后，仍可通过托盘或快捷键操作。"}</p>
      <label className="mt-5 flex cursor-pointer items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={remember} disabled={pending} onChange={event => setRemember(event.target.checked)} />记住我的选择</label>
      {error && <p role="alert" className="mt-3 text-xs text-red-600">{error}</p>}
    </div>
    <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4 text-xs">
      <button type="button" disabled={pending} onClick={() => void choose(null)} className="rounded-lg border border-slate-200 px-3 py-2 text-slate-600 hover:bg-slate-50">取消</button>
      <button type="button" disabled={pending} onClick={() => void choose("exit")} className="rounded-lg border border-slate-200 px-3 py-2 text-slate-700 hover:bg-slate-50">退出程序</button>
      <button type="button" disabled={pending} onClick={() => void choose("tray")} className="rounded-lg bg-blue-600 px-3 py-2 text-white hover:bg-blue-700">最小化到托盘</button>
    </div>
  </Modal>;
}
