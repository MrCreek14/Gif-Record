import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageSequence


def frames(path):
    with Image.open(path) as image:
        assert image.info.get("loop") == 0, f"缺少循环 {path}"
        return [frame.convert("RGB").copy() for frame in ImageSequence.Iterator(image)]


def verify_floating(images, proof, label):
    region = proof["region"]
    position = proof["controls"]["position"]
    size = proof["controls"]["outerSize"]
    scale_x = images[0].width / region["width"]
    scale_y = images[0].height / region["height"]
    left = max(position["x"], region["x"] + 210)
    right = min(position["x"] + size["width"], region["x"] + region["width"])
    top = max(position["y"], region["y"])
    bottom = min(position["y"] + size["height"], region["y"] + region["height"])
    box = (math.ceil((left - region["x"]) * scale_x) + 2,
           math.ceil((top - region["y"]) * scale_y) + 2,
           math.floor((right - region["x"]) * scale_x) - 2,
           math.floor((bottom - region["y"]) * scale_y) - 2)
    assert box[2] - box[0] > 10 and box[3] - box[1] > 10, f"浮条验证区域无效 {label} {box}"
    for index, image in enumerate(images):
        patch = image.crop(box)
        assert patch.getcolors(patch.width * patch.height) == [
            (patch.width * patch.height, (255, 140, 0))
        ], f"{label} 第 {index + 1} 帧含浮条或背景缺失 {box}"
    print(f"{label} {len(images)} 帧，浮条位置背景完整 {box}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory")
    args = parser.parse_args()
    directory = Path(args.directory)
    report = json.loads((directory / "ipc-check.json").read_text(encoding="utf-8"))
    window = frames(directory / "window.gif")
    assert len(window) > 2 and all(frame.size == (200, 150) for frame in window)
    assert any(frame.getpixel((5, 75)) == (0, 0, 0)
               and frame.getpixel((195, 75)) == (0, 0, 0)
               and frame.getpixel((170, 75)) == (255, 255, 255)
               for frame in window), "窗口缩放未保留固定画布和黑色留边"
    fullscreen = frames(directory / "fullscreen.gif")
    assert fullscreen[0].size == (960, 540), "全屏输出尺寸错误"
    assert fullscreen[0].crop((120, 90, 960, 540)).getcolors(960 * 540) == [
        (840 * 450, (255, 255, 255))
    ], "全屏第一帧包含浮层或无关画面"
    verify_floating(fullscreen, report["corporate"]["fullscreenControls"], "全屏")
    large_region = frames(directory / "large-region.gif")
    verify_floating(large_region, report["corporate"]["largeRegionControls"], "大选区")
    fullscreen[0].save(directory / "fullscreen-first-frame.png")
    large_region[0].save(directory / "large-region-first-frame.png")
    ordinary = frames(directory / "default.gif")
    optimized = frames(directory / "optimized.gif")
    assert all(frame.size == (200, 150) for frame in ordinary + optimized)
    colors = lambda images: set().union(*(set(color for _, color in frame.getcolors(200 * 150)) for frame in images))
    normal_colors, optimized_colors = colors(ordinary), colors(optimized)
    # These flat colors remain exact in both recording modes (255 color slots).
    assert (255, 255, 255) in normal_colors & optimized_colors, "纯白背景失真"
    for color in [(65, 105, 225), (34, 139, 34)]:
        assert color in normal_colors & optimized_colors, f"平坦颜色未精确保留 {color}"
    print(f"窗口 {len(window)} 帧 固定画布留边通过")
    print(f"全屏与大选区浮条排除捕获通过")
    print(f"颜色 普通 {len(normal_colors)} / 渐变优化 {len(optimized_colors)} 种，平坦颜色精确保留")


if __name__ == "__main__":
    main()
