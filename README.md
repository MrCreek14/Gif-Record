# GIF录制

Windows 本地轻量 GIF 录制软件，Tauri 2 + React + Tailwind CSS 4，中文企业简洁风界面。
运行时不联网，不上传屏幕内容。

## 使用

双击根目录 **启动.cmd**，或 `dist-tauri/lightgif.exe`。要求 Windows 10/11 x64 和 Microsoft Edge WebView2 Runtime，不需要 .NET。

1. 选择区域选框、应用窗口或一块显示器。区域可拖选、移动、八方向缩放；Space 临时移动，Enter 确认，Esc 取消。“选择区域”只调整范围；无选区时点“开始录制”，确认后直接倒计时。
2. 主窗口在三秒倒计时期间隐藏，点“取消”可中止；全屏或没有外部停靠位置时，倒计时显示在范围内，采集前隐藏。区域录完清除选区，可用“使用上次区域”直接复用并倒计时；窗口和显示器保留来源，方便继续录制。
3. 帧率为 10/15/24/30 FPS，默认 10。可开关录制鼠标指针、改善渐变色彩；色彩优化可能增加耗时和文件大小。参数在选区、倒计时、录制、暂停和保存期间锁定；输出目录在底栏修改。
4. 录制浮层优先停靠在范围外；暂停时区域模式可以“移动”，保持大小。窗口模式随目标移动，缩放时固定 GIF 画布并留边；最小化自动暂停，恢复后手动继续，关闭自动保存。窗口录制采集可见屏幕，遮挡会影响画面，不支持后台或受保护内容。
5. 自动生成 `gif_年月日_时分秒_毫秒.gif`，同名追加序号。暂停时间不会进入 GIF 播放时长。
6. 最近记录全部保留、分页加载，点击缩略图或文件名在应用内播放 GIF。更多菜单支持改名、复制路径、外部打开，行内支持定位、移入回收站。系统无法回收时显示 Windows 警告，不静默永久删除。

| 快捷键 | 操作 |
| --- | --- |
| Ctrl+Shift+F9 | 按当前来源开始，区域模式未选区时框选 |
| Ctrl+Shift+F8 | 暂停 / 继续 |
| Ctrl+Shift+F10 | 停止并保存 |

快捷键被占用时会给出提示。录制边框与控制条贴在选区外侧，不遮挡、不拦截选区内的操作；没有可用位置时，通过托盘或快捷键控制。录制中关闭主窗口或退出，会先停止并保存。

## 输出

默认输出到 `dist/Recordings`，不存在时首次录制自动创建。最近列表保存在用户应用数据目录。

采集与编码在独立线程运行，队列最多两帧，不缓存整段录屏。最长边缩放至 960 像素，固定 256 色表降低编码成本，渐变颜色可能有色阶。

## 构建与验证

开发环境需要 Node.js、Rust、Visual Studio C++ 工具链与 WebView2。

```powershell
cd tauri-app
npm ci
cargo install tauri-cli --version '^2' --locked
cargo tauri dev
cargo tauri build --no-bundle
```

根目录 `构建.cmd` 构建并更新 `dist-tauri/lightgif.exe`。

`powershell -ExecutionPolicy Bypass -File scripts/verify-tauri.ps1` 执行前端测试、Rust 测试与构建。加 `-DesktopSmoke` 会创建专用动画测试窗口，验证选区倒计时、窗口跟随与生命周期、全屏、参数锁、内置预览、历史操作和错误恢复，并由 Pillow 独立解码 GIF。

验收说明与性能对比见 `docs/tauri-validation.md`。合成编码基准不代表所有实际录制的 FPS；混合 DPI 多显示器需要现场验证。

## 目录

- `tauri-app` 前端与 Rust 原生程序
- `dist-tauri` 可执行文件
- `.delegate` DeepSeek V4.1 Flash 委派任务与执行证据
- `artifacts` 测试 GIF、性能数据和界面验收图
