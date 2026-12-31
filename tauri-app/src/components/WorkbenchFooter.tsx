import { FolderOpen } from "@phosphor-icons/react";
import { shortenPath } from "../format";

export function WorkbenchFooter({
  outputDir,
  busy,
  onChangeDirectory,
  onOpenDirectory,
}: {
  outputDir: string;
  busy: boolean;
  onChangeDirectory: () => Promise<void>;
  onOpenDirectory: () => Promise<void>;
}) {
  return (
    <footer className="statusbar">
      <FolderOpen size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      <button
        type="button"
        title={outputDir}
        onClick={() => void onOpenDirectory()}
        className="path"
      >
        {shortenPath(outputDir)}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void onChangeDirectory()}
        className="link-btn"
      >
        更改
      </button>
      <div className="flex-1" />
      <div className="shortcuts">
        <kbd className="kbd-chip">Ctrl+Shift+F9</kbd>
        <span>开始</span>
        <span className="sep">·</span>
        <kbd className="kbd-chip">Ctrl+Shift+F8</kbd>
        <span>暂停</span>
        <span className="sep">·</span>
        <kbd className="kbd-chip">Ctrl+Shift+F10</kbd>
        <span>停止</span>
      </div>
    </footer>
  );
}
