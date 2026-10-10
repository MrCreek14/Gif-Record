import { useEffect, useMemo, useRef, useState } from "react";
import type { TrimGroup, TrimSession, TrimTile } from "../types";
import { trimTimeLabel, visibleFrameRange } from "../trim";
import { cx } from "./ui";

type PickMode = "set" | "range" | "toggle";
interface TimelineItem { index: number; end: number; label: string; caption?: string }

function TrimStrip({ session, items, tiles, active, current, selected, excluded, label, cardWidth, onPick, onExtend }: {
  session: TrimSession; items: TimelineItem[]; tiles: ReadonlyMap<number, TrimTile>;
  active: number; current: number; selected: ReadonlySet<number>; excluded: ReadonlySet<number>;
  label: string; cardWidth: number; onPick: (index: number, mode: PickMode) => void; onExtend?: (index: number) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ left: 0, width: 0 });
  const stride = cardWidth + 8;
  const range = visibleFrameRange(items.length, cardWidth, bounds.left, bounds.width);
  useEffect(() => {
    const element = viewport.current!;
    const measure = () => setBounds({ left: element.scrollLeft, width: element.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const element = viewport.current!;
    const left = Math.max(0, active) * stride;
    if (left < element.scrollLeft) element.scrollLeft = left;
    else if (left + cardWidth > element.scrollLeft + element.clientWidth) element.scrollLeft = left + cardWidth - element.clientWidth;
    setBounds({ left: element.scrollLeft, width: element.clientWidth });
  }, [active, stride, cardWidth, items]);

  const height = session.tileHeight + (items[0]?.caption ? 43 : 23);
  return <div ref={viewport} tabIndex={-1} aria-label={label} className="overflow-x-auto overflow-y-hidden pb-1 outline-none"
    onScroll={(event) => setBounds({ left: event.currentTarget.scrollLeft, width: event.currentTarget.clientWidth })}>
    <div className="relative my-1" style={{ width: items.length * stride, height }}>
      {items.slice(range.start, range.end).map((item, offset) => {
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
          }} onPointerEnter={() => onExtend?.(item.index)}
          className={cx("absolute top-0 flex flex-col items-center overflow-hidden rounded border bg-white text-slate-600 transition-shadow duration-100",
            selectedCount > 0 ? "border-blue-600 bg-blue-50" : isCurrent ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:border-slate-300",
            fullyExcluded && "opacity-35 grayscale")}
          style={{ left: (range.start + offset) * stride, width: cardWidth, height }}>
          <span className="relative shrink-0 bg-slate-100" style={{ width: session.tileWidth, height: session.tileHeight,
            backgroundImage: tile ? `url(${tile.url})` : undefined, backgroundPosition: tile ? `-${tile.x}px -${tile.y}px` : undefined }}>
            {!tile && <span className="text-[10px] text-slate-400">{item.index + 1}</span>}
            {selectedCount > 0 && <span aria-hidden className="pointer-events-none absolute inset-0 bg-blue-500/25" />}
            {excludedCount > 0 && <span aria-hidden className="absolute right-0 top-0 bg-white/90 px-1 text-[10px] text-red-600">{fullyExcluded ? "已删" : `删 ${excludedCount}`}</span>}
          </span>
          <span className="mt-1 text-[10px] leading-3">{item.label}</span>
          {item.caption && <span className="mt-1 text-[10px] leading-3 text-slate-400">{item.caption}{selectedCount > 0 ? ` · 选 ${selectedCount}` : ""}</span>}
        </button>;
      })}
    </div>
  </div>;
}

export function TrimTimeline({ session, groups, groupIndex, overview, detail, loading, current, selected, excluded, onPick, onExtend }: {
  session: TrimSession; groups: TrimGroup[]; groupIndex: number;
  overview: ReadonlyMap<number, TrimTile>; detail: ReadonlyMap<number, TrimTile>; loading: boolean;
  current: number; selected: ReadonlySet<number>; excluded: ReadonlySet<number>;
  onPick: (index: number, mode: PickMode) => void; onExtend: (index: number) => void;
}) {
  const group = groups[groupIndex];
  const groupItems = useMemo(() => groups.map((value) => ({ index: value.start, end: value.end,
    label: `${trimTimeLabel(value.startMs)}–${trimTimeLabel(value.endMs)}`, caption: `${value.end - value.start} 帧` })), [groups]);
  const frameItems = useMemo(() => group ? Array.from({ length: group.end - group.start }, (_, offset) => ({
    index: group.start + offset, end: group.start + offset + 1, label: `第 ${group.start + offset + 1} 帧`,
  })) : [], [group]);
  return <div className="shrink-0 space-y-2">
    <div className="flex items-center justify-between text-xs text-slate-500">
      <span>时间组 · 每 0.5 秒一组</span><span>{groups.length} 组 · 点击查看详细帧</span>
    </div>
    <TrimStrip session={session} items={groupItems} tiles={overview} active={groupIndex} current={current} selected={selected} excluded={excluded}
      label="时间组" cardWidth={Math.max(120, session.tileWidth)} onPick={onPick} />
    {group && <>
      <div className="flex items-center gap-3 text-xs text-slate-500">
        <span>组内帧 · {trimTimeLabel(group.startMs)}–{trimTimeLabel(group.endMs)} · 第 {group.start + 1}–{group.end} 帧</span>
        {loading && <span role="status">正在加载详细帧…</span>}
      </div>
      <TrimStrip session={session} items={frameItems} tiles={detail} active={current - group.start} current={current} selected={selected} excluded={excluded}
        label="组内帧时间轴" cardWidth={Math.max(64, session.tileWidth)} onPick={onPick} onExtend={onExtend} />
    </>}
  </div>;
}
