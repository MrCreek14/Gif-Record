import { FolderOpen } from "@phosphor-icons/react";
export function WorkbenchFooter({ outputDir, busy, onChangeDirectory, onOpenDirectory }: { outputDir: string; busy: boolean; onChangeDirectory: () => Promise<void>; onOpenDirectory: () => Promise<void> }) {
  return <footer className="workbench-footer flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-500">
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <FolderOpen size={17} className="shrink-0" />
      <span className="shrink-0">保存至</span>
      <button
        title={outputDir}
        onClick={() => void onOpenDirectory()}
        className="min-w-0 truncate text-left text-slate-700 hover:text-blue-700">{outputDir}</button>
      <button
        disabled={busy}
        onClick={() => void onChangeDirectory()}
        className="shrink-0 text-blue-600 hover:text-blue-700">更改</button>
    </div>
    <div className="flex flex-wrap gap-3">{[{ keys: "Ctrl+Shift+F9", label: "开始" }, { keys: "Ctrl+Shift+F8", label: "暂停/继续" }, { keys: "Ctrl+Shift+F10", label: "停止" }].map(item => <span key={item.keys} className="inline-flex items-center gap-1.5">
      <kbd className="rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 font-sans text-xs text-slate-600">{item.keys}</kbd>{item.label}</span>)}</div>
  </footer>;
}
