import { useEffect, useMemo, useRef, useState } from "react";
import type { TrimGroup, TrimSession, TrimTile } from "../types";
import { trimTimeLabel, visibleFrameRange } from "../trim";
import { cx } from "./ui";

type PickMode = "set" | "range" | "toggle";
interface TimelineItem { index: number; end: number; label: string; caption?: string }

function TrimGrid({ session, items, tiles, active, current, selected, excluded, label, onPick, onExtend }: {
  session: TrimSession; items: TimelineItem[]; tiles: ReadonlyMap<number, TrimTile>;
  active: number; current: number; selected: ReadonlySet<number>; excluded: ReadonlySet<number>;
  label: string; onPick: (index: number, mode: PickMode) => void; onExtend?: (index: number, pressed: boolean) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ top: 0, width: 0, height: 0 });
  const cardWidth = Math.max(1, bounds.width);
  const scale = Math.min(cardWidth / session.tileWidth, 80 / session.tileHeight);
  const imageHeight = session.tileHeight * scale;
  const cardHeight = imageHeight + (items[0]?.caption ? 43 : 23);
  const stride = cardHeight + 8;
  const rowCount = items.length;
  const rows = visibleFrameRange(rowCount, cardHeight, bounds.top, bounds.height);
  const start = rows.start;
  const end = rows.end;
  useEffect(() => {
    const element = viewport.current!;
    const measure = () => setBounds({ top: element.scrollTop, width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = viewport.current!;
    const top = Math.max(0, active) * stride;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + cardHeight > element.scrollTop + element.clientHeight) element.scrollTop = top + cardHeight - element.clientHeight;
    setBounds({ top: element.scrollTop, width: element.clientWidth, height: element.clientHeight });
  }, [active, stride, cardHeight, bounds.width, bounds.height, items]);

  return <div ref={viewport} tabIndex={-1} aria-label={label} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
    onScroll={(event) => setBounds({ top: event.currentTarget.scrollTop, width: event.currentTarget.clientWidth, height: event.currentTarget.clientHeight })}>
    <div className="relative" style={{ height: Math.max(0, rowCount * stride - 8) }}>
      {items.slice(start, end).map((item, offset) => {
        const tile = tiles.get(item.index);
        let selectedCount = 0, excludedCount = 0;
        for (let index = item.index; index < item.end; index++) {
          if (selected.has(index)) selectedCount++;
          if (excluded.has(index)) excludedCount++;
        }
        const isCurrent = current >= item.index && current < item.end;
        const fullyExcluded = excludedCount === item.end - item.index;
        return <button key={item.index} type="button" aria-label={item.label} aria-pressed={selectedCount > 0}
          aria-current={isCurrent ? "true" : undefined} data-excluded={fullyExcluded || undefined}
          onPointerDown={(event) => {
            event.preventDefault(); viewport.current?.focus();
            onPick(item.index, event.shiftKey ? "range" : event.ctrlKey || event.metaKey ? "toggle" : "set");
          }} onPointerEnter={(event) => onExtend?.(item.index, (event.buttons & 1) !== 0)}
          className={cx(
            "absolute flex flex-col items-center overflow-hidden rounded-[6px] border text-[var(--text-secondary)] transition-shadow duration-100",
            selectedCount > 0
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : isCurrent
                ? "border-2 border-[var(--accent)] bg-white"
                : "border-[var(--border-subtle)] bg-white hover:border-[var(--border-strong)]",
            fullyExcluded && "opacity-35 grayscale",
          )}
          style={{ left: 0, top: (start + offset) * stride, width: cardWidth, height: cardHeight }}>
          <span className="relative flex w-full shrink-0 justify-center overflow-hidden bg-[var(--surface-chrome)]" style={{ height: imageHeight }}>
          <span className="absolute top-0" style={{ width: session.tileWidth, height: session.tileHeight, transform: `scale(${scale})`, transformOrigin: "top center",
            backgroundImage: tile ? `url(${tile.url})` : undefined, backgroundPosition: tile ? `-${tile.x}px -${tile.y}px` : undefined }}>
          </span>
            {!tile && <span className="text-[10px] text-[var(--text-disabled)]">{item.index + 1}</span>}
            {selectedCount > 0 && <span aria-hidden className="pointer-events-none absolute inset-0 bg-[rgba(46,91,216,.20)]" />}
            {excludedCount > 0 && <span aria-hidden className="absolute right-0 top-0 bg-white/90 px-1 text-[10px] text-[var(--danger)]">{fullyExcluded ? "已删" : `删 ${excludedCount}`}</span>}
          </span>
          <span className="mt-1 text-[10px] leading-3">{item.label}</span>
          {item.caption && <span className="mt-1 text-[10px] leading-3 text-[var(--text-tertiary)]">{item.caption}{selectedCount > 0 ? ` · 选 ${selectedCount}` : ""}</span>}
        </button>;
      })}
    </div>
  </div>;
}

export function TrimTimeline({ session, groups, groupIndex, overview, detail, loading, current, selected, excluded, onPick, onGroupPick, onExtend, onSelectGroup }: {
  session: TrimSession; groups: TrimGroup[]; groupIndex: number;
  overview: ReadonlyMap<number, TrimTile>; detail: ReadonlyMap<number, TrimTile>; loading: boolean;
  current: number; selected: ReadonlySet<number>; excluded: ReadonlySet<number>;
  onPick: (index: number, mode: PickMode) => void; onExtend: (index: number, pressed: boolean) => void;
  onGroupPick: (index: number, mode: PickMode) => void;
  onSelectGroup: (invert: boolean) => void;
}) {
  const group = groups[groupIndex];
  const groupItems = useMemo(() => groups.map((value) => ({ index: value.start, end: value.end,
    label: `${trimTimeLabel(value.startMs)}–${trimTimeLabel(value.endMs)}`, caption: `${value.end - value.start} 帧` })), [groups]);
  const frameItems = useMemo(() => group ? Array.from({ length: group.end - group.start }, (_, offset) => ({
    index: group.start + offset, end: group.start + offset + 1, label: `第 ${group.start + offset + 1} 帧`,
  })) : [], [group]);
  return <div className="trim-timeline">
    <section className="trim-timeline-section">
    <div className="flex shrink-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
      <span className="font-medium">时间组</span>
      <span className="text-[10px] text-[var(--text-tertiary)]">每 0.5 秒一组 · {groups.length} 组</span>
    </div>
    <TrimGrid session={session} items={groupItems} tiles={overview} active={groupIndex} current={current} selected={selected} excluded={excluded}
      label="时间组" onPick={onGroupPick} />
    </section>
    {group && <section className="trim-timeline-section">
      <div className="flex shrink-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
        <div className="flex items-center justify-between gap-1">
          <span className="font-medium">组内帧</span>
          <div className="flex gap-1">
            <button className="secondary-button !h-6 !px-2 !py-0 !text-[10px]" aria-label="组内帧全选" title="选择当前组保留帧" onClick={() => onSelectGroup(false)}>全选</button>
            <button className="secondary-button !h-6 !px-2 !py-0 !text-[10px]" aria-label="组内帧反选" title="反选当前组保留帧" onClick={() => onSelectGroup(true)}>反选</button>
          </div>
        </div>
        <span className="text-[10px] text-[var(--text-tertiary)]">{trimTimeLabel(group.startMs)}–{trimTimeLabel(group.endMs)} · 第 {group.start + 1}–{group.end} 帧</span>
        {loading && <span className="text-[10px] text-[var(--text-tertiary)]" role="status">正在加载详细帧…</span>}
      </div>
      <TrimGrid session={session} items={frameItems} tiles={detail} active={current - group.start} current={current} selected={selected} excluded={excluded}
        label="组内帧时间轴" onPick={onPick} onExtend={onExtend} />
    </section>}
  </div>;
}
