import { describe, expect, it } from "vitest";
import { baseName, formatBytes, formatDateTime, formatDuration, formatFriendlyDateTime, shortenPath } from "./format";

describe("formatDuration", () => {
  it("一小时以内显示 分:秒", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(5_000)).toBe("00:05");
    expect(formatDuration(65_000)).toBe("01:05");
    expect(formatDuration(3_599_000)).toBe("59:59");
  });

  it("超过一小时显示 时:分:秒", () => {
    expect(formatDuration(3_600_000)).toBe("01:00:00");
    expect(formatDuration(3_725_000)).toBe("01:02:05");
  });

  it("负数与非法值归零", () => {
    expect(formatDuration(-100)).toBe("00:00");
    expect(formatDuration(Number.NaN)).toBe("00:00");
  });
});

describe("formatBytes", () => {
  it("按量级格式化", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2_048)).toBe("2 KB");
    expect(formatBytes(1_572_864)).toBe("1.5 MB");
    expect(formatBytes(-1)).toBe("—");
  });
});

describe("formatDateTime", () => {
  it("非法输入原样返回", () => {
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });

  it("合法 ISO 输出年-月-日 时:分", () => {
    const value = formatDateTime(new Date(2026, 9, 8, 9, 5).toISOString());
    expect(value).toBe("2026-10-08 09:05");
  });
});

describe("baseName", () => {
  it("去掉 gif 扩展名用于编辑", () => {
    expect(baseName("产品演示.gif")).toBe("产品演示");
    expect(baseName("demo.GIF")).toBe("demo");
    expect(baseName("no-extension")).toBe("no-extension");
    expect(baseName("两个.gif.gif")).toBe("两个.gif");
  });
});

describe("formatFriendlyDateTime", () => {
  const now = new Date(2026, 11, 28, 14, 0);

  it("当天显示今天，昨天显示昨天，同年显示月日，跨年显示年月日", () => {
    expect(formatFriendlyDateTime(new Date(2026, 11, 28, 9, 5).toISOString(), now)).toBe("今天 09:05");
    expect(formatFriendlyDateTime(new Date(2026, 11, 27, 17, 32).toISOString(), now)).toBe("昨天 17:32");
    expect(formatFriendlyDateTime(new Date(2026, 11, 25, 14, 6).toISOString(), now)).toBe("12月25日 14:06");
    expect(formatFriendlyDateTime(new Date(2025, 0, 3, 8, 9).toISOString(), now)).toBe("2025年1月3日 08:09");
  });

  it("非法输入原样返回", () => {
    expect(formatFriendlyDateTime("bad-date", now)).toBe("bad-date");
  });
});

describe("shortenPath", () => {
  it("短路径保持不变", () => {
    expect(shortenPath("D:\\Gifs", 36)).toBe("D:\\Gifs");
  });

  it("长 Windows 路径保留盘符与末尾两段", () => {
    expect(shortenPath("D:\\Develop_Tools\\GifRecorder\\dist\\Recordings", 36)).toBe("D:\\…\\dist\\Recordings");
  });
});
