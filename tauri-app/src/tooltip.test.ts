import { describe, expect, it } from "vitest";
import { tooltipPlacement } from "./tooltip";

describe("tooltipPlacement", () => {
  it("下方空间充足时朝下", () => {
    expect(tooltipPlacement({ top: 100, bottom: 116 }, { top: 0, bottom: 900 }, 60)).toBe("bottom");
  });

  it("下方不足、上方充足时朝上（贴近容器底部）", () => {
    expect(tooltipPlacement({ top: 700, bottom: 716 }, { top: 0, bottom: 720 }, 60)).toBe("top");
  });

  it("刚好放得下时朝下，差一点就朝上", () => {
    // 需要 height + gap = 60 + 8 = 68
    expect(tooltipPlacement({ top: 700, bottom: 716 }, { top: 0, bottom: 784 }, 60)).toBe("bottom");
    expect(tooltipPlacement({ top: 700, bottom: 716 }, { top: 0, bottom: 783 }, 60)).toBe("top");
  });

  it("上下都不足时选空间更大的一侧", () => {
    expect(tooltipPlacement({ top: 150, bottom: 166 }, { top: 0, bottom: 200 }, 400)).toBe("top");
    expect(tooltipPlacement({ top: 20, bottom: 36 }, { top: 0, bottom: 200 }, 400)).toBe("bottom");
  });

  it("自定义间距生效", () => {
    expect(tooltipPlacement({ top: 700, bottom: 716 }, { top: 0, bottom: 778 }, 60, 2)).toBe("bottom");
  });
});
