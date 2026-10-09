#!/usr/bin/env python3
"""Pillow 逐帧真实解码 GIF，独立于 C# 编码器验证。"""
import argparse
import hashlib
import os
import sys

from PIL import Image


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--min-frames", type=int, default=1)
    ap.add_argument("--loop", type=int, default=None)
    ap.add_argument("--min-total-ms", type=int, default=0)
    ap.add_argument("--max-total-ms", type=int, default=0)
    ap.add_argument("--require-change", action="store_true")
    ap.add_argument("--width", type=int)
    ap.add_argument("--height", type=int)
    args = ap.parse_args()

    if not os.path.isfile(args.path):
        print(f"MISSING {args.path}")
        return 2

    try:
        im = Image.open(args.path)
        n = im.n_frames
        hashes = []
        total = 0
        for i in range(n):
            im.seek(i)
            im.load()  # 强制真实解码
            rgba = im.convert("RGBA").tobytes()
            hashes.append(hashlib.sha256(rgba).hexdigest()[:12])
            total += im.info.get("duration", 0)
    except Exception as exc:  # noqa: BLE001
        print(f"DECODE-ERROR {args.path}: {type(exc).__name__} {exc}")
        return 2

    loop = im.info.get("loop", None)
    distinct = len(set(hashes))
    size = os.path.getsize(args.path)
    print(f"{args.path}: frames={n} distinct={distinct} loop={loop} "
          f"totalMs={total} bytes={size}")

    ok = True
    if args.width is not None and im.width != args.width:
        print(f"  FAIL width {im.width} != {args.width}")
        ok = False
    if args.height is not None and im.height != args.height:
        print(f"  FAIL height {im.height} != {args.height}")
        ok = False
    if n < args.min_frames:
        print(f"  FAIL frames {n} < {args.min_frames}")
        ok = False
    if args.loop is not None and loop != args.loop:
        print(f"  FAIL loop {loop} != {args.loop}")
        ok = False
    if args.require_change and distinct < 2:
        print("  FAIL 各帧像素完全相同")
        ok = False
    if args.min_total_ms and total < args.min_total_ms:
        print(f"  FAIL totalMs {total} < {args.min_total_ms}")
        ok = False
    if args.max_total_ms and total > args.max_total_ms:
        print(f"  FAIL totalMs {total} > {args.max_total_ms}")
        ok = False

    print("  OK" if ok else "  ERROR")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
