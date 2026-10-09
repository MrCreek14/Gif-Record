import { expect, it } from "vitest";
import { FPS_PRESETS, estimateOutputSize, formatAspectRatio, historyBytes } from "./recording";
import config from "../src-tauri/tauri.conf.json";
it("原生标题与界面保持一致", () => {
  expect(config.productName).toBe("GIF录制");
  expect(config.app.windows[0]?.title).toBe("GIF录制");
});
it("四档帧率与实际输出尺寸", () => {
  expect(FPS_PRESETS).toEqual([10, 15, 24, 30]);
  expect(estimateOutputSize({ x: 0, y: 0, width: 1280, height: 720 })).toEqual({ width: 960, height: 540 });
  expect(formatAspectRatio({ x: 0, y: 0, width: 1280, height: 720 })).toBe("16:9");
  expect(estimateOutputSize({ x: -100, y: 0, width: 320, height: 240 })).toEqual({ width: 320, height: 240 });
});
it("统计全部记录", () => {
  expect(historyBytes(Array.from({ length: 30 }, () => ({ bytes: 100 })))).toBe(3000);
});
