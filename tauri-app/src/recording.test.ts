import { expect, it } from "vitest";
import { FPS_PRESETS, estimateOutputSize, formatAspectRatio, historyBytes } from "./recording";
import config from "../src-tauri/tauri.conf.json";
it("原生标题与界面保持一致", () => {
  expect(config.productName).toBe("GIF录制");
  expect(config.app.windows[0]?.title).toBe("GIF录制");
});
it("四档帧率与实际输出尺寸", () => {
  expect(FPS_PRESETS).toEqual([10, 15, 24, 30]);
  expect(estimateOutputSize({ x: 0, y: 0, width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
  expect(formatAspectRatio({ x: 0, y: 0, width: 1280, height: 720 })).toBe("16:9");
  expect(estimateOutputSize({ x: -100, y: 0, width: 320, height: 240 })).toEqual({ width: 320, height: 240 });
});
it("原始分辨率与可选缩放保持比例且不放大小选区", () => {
  const region = { x: 0, y: 0, width: 3840, height: 2160 };
  expect(estimateOutputSize(region, 0)).toEqual({ width: 3840, height: 2160 });
  expect(estimateOutputSize(region, 1920)).toEqual({ width: 1920, height: 1080 });
  expect(estimateOutputSize(region, 1280)).toEqual({ width: 1280, height: 720 });
  expect(estimateOutputSize(region, 960)).toEqual({ width: 960, height: 540 });
  expect(estimateOutputSize({ ...region, width: 1080, height: 1920 }, 960)).toEqual({ width: 540, height: 960 });
  expect(estimateOutputSize({ ...region, width: 320, height: 240 }, 960)).toEqual({ width: 320, height: 240 });
});
it("统计全部记录", () => {
  expect(historyBytes(Array.from({ length: 30 }, () => ({ bytes: 100 })))).toBe(3000);
});
