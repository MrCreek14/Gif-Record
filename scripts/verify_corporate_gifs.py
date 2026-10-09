import argparse
from pathlib import Path

from PIL import Image, ImageSequence


def frames(path):
    with Image.open(path) as image:
        assert image.info.get("loop") == 0, f"缺少循环 {path}"
        return [frame.convert("RGB").copy() for frame in ImageSequence.Iterator(image)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory")
    args = parser.parse_args()
    directory = Path(args.directory)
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
    print(f"全屏 {len(fullscreen)} 帧 首帧浮层隐藏通过")
    print(f"颜色 普通 {len(normal_colors)} / 渐变优化 {len(optimized_colors)} 种，平坦颜色精确保留")


if __name__ == "__main__":
    main()
