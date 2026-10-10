import { useEffect, useRef, useState } from "react";
import type { Bridge } from "./bridge";
import type { TrimSession, TrimTile } from "./types";
import { thumbnailObjectUrl } from "./trim";

/**
 * 按需胶片缓存
 */
export function useTrimTiles(bridge: Bridge, id: string | undefined, session: TrimSession | null, indices: number[]) {
  const cache = useRef(new Map<number, TrimTile>());
  const urls = useRef<string[]>([]);
  const [tiles, setTiles] = useState<ReadonlyMap<number, TrimTile>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    cache.current = new Map();
    urls.current = [];
    setTiles(new Map());
    const ownedUrls = urls.current;
    return () => { for (const url of ownedUrls) URL.revokeObjectURL(url); };
  }, [bridge, id, session]);

  useEffect(() => {
    setError(null);
    const missing = indices.filter((index) => !cache.current.has(index));
    if (!id || !session || missing.length === 0) { setLoading(false); return; }
    let cancelled = false;
    let stop: (() => void) | undefined;
    let received = 0;
    setLoading(true);
    bridge.loadTrimThumbnails(id, missing, (batch) => {
      if (cancelled) return;
      const url = thumbnailObjectUrl(batch.dataUrl);
      urls.current.push(url);
      batch.indices.forEach((index, offset) => cache.current.set(index, {
        url, x: offset % batch.cols * session.tileWidth, y: Math.floor(offset / batch.cols) * session.tileHeight,
      }));
      received += batch.indices.length;
      setTiles(new Map(cache.current));
      if (received === missing.length) setLoading(false);
    }, (message) => { if (!cancelled) { setError(message); setLoading(false); } })
      .then((cleanup) => { if (cancelled) cleanup(); else stop = cleanup; })
      .catch((reason) => { if (!cancelled) { setError(String(reason)); setLoading(false); } });
    return () => { cancelled = true; stop?.(); };
  }, [bridge, id, session, indices]);

  return { tiles, error, loading };
}
