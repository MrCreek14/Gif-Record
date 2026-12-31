use crate::model::Region;
use std::{path::Path, ptr};
use windows_sys::Win32::{Foundation::{LPARAM, RECT}, Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONULL, HDC, HMONITOR}, UI::{Shell::{ShellExecuteW, SHFileOperationW, SHFILEOPSTRUCTW, FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_SILENT, FOF_WANTNUKEWARNING}, WindowsAndMessaging::{GetSystemMetrics, GetWindowRect, SetWindowDisplayAffinity, GetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, SW_SHOWNORMAL}}};

fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(Some(0)).collect() }
pub fn bounds() -> Region { unsafe { Region { x:GetSystemMetrics(76), y:GetSystemMetrics(77), width:GetSystemMetrics(78) as u32, height:GetSystemMetrics(79) as u32 } } }
unsafe extern "system" fn collect_monitor(monitor:HMONITOR,_dc:HDC,_rect:*mut RECT,data:LPARAM)->windows_sys::core::BOOL {
    let list=&mut *(data as *mut Vec<Region>);let mut info:MONITORINFO=std::mem::zeroed();info.cbSize=std::mem::size_of::<MONITORINFO>() as u32;
    if !monitor.is_null()&&GetMonitorInfoW(monitor,&mut info)!=0 { let work=info.rcWork;list.push(Region{x:work.left,y:work.top,width:(work.right-work.left) as u32,height:(work.bottom-work.top) as u32}); }
    1
}
/// 显示器工作区列表
pub fn monitors() -> Vec<Region> { let mut list:Vec<Region>=Vec::new();unsafe{EnumDisplayMonitors(ptr::null_mut(),ptr::null(),Some(collect_monitor),&mut list as *mut _ as LPARAM);}list }
unsafe extern "system" fn collect_display(monitor:HMONITOR,_dc:HDC,_rect:*mut RECT,data:LPARAM)->windows_sys::core::BOOL {
    let list=&mut *(data as *mut Vec<Region>);let mut info:MONITORINFO=std::mem::zeroed();info.cbSize=std::mem::size_of::<MONITORINFO>() as u32;
    if GetMonitorInfoW(monitor,&mut info)!=0{let r=info.rcMonitor;list.push(Region{x:r.left,y:r.top,width:(r.right-r.left) as u32,height:(r.bottom-r.top) as u32});}1
}
pub fn display_regions()->Vec<Region>{let mut list=Vec::new();unsafe{EnumDisplayMonitors(ptr::null_mut(),ptr::null(),Some(collect_display),&mut list as *mut _ as LPARAM);}list}
pub fn valid_region(r: Region) -> bool {
    let b = bounds();
    r.valid() && r.x >= b.x && r.y >= b.y && i64::from(r.x)+i64::from(r.width) <= i64::from(b.x)+i64::from(b.width)
        && i64::from(r.y)+i64::from(r.height) <= i64::from(b.y)+i64::from(b.height)
}
pub fn open(path: &Path, reveal: bool) -> Result<(), String> {
    if !path.is_file() { return Err("文件已不存在".into()); }
    let target = wide(if reveal { "explorer.exe" } else { path.to_str().ok_or("路径无效")? });
    let verb = wide("open");
    let arguments = wide(&format!("/select,\"{}\"", path.display()));
    let result = unsafe { ShellExecuteW(ptr::null_mut(), verb.as_ptr(), target.as_ptr(), if reveal { arguments.as_ptr() } else { ptr::null() }, ptr::null(), SW_SHOWNORMAL) };
    if (result as isize) <= 32 { return Err("无法打开文件".into()); }
    Ok(())
}
pub fn open_directory(path:&Path)->Result<(),String>{
    std::fs::create_dir_all(path).map_err(|_|"无法访问输出目录")?;
    let target=wide(path.to_str().ok_or("目录路径无效")?);let verb=wide("open");
    let result=unsafe{ShellExecuteW(ptr::null_mut(),verb.as_ptr(),target.as_ptr(),ptr::null(),ptr::null(),SW_SHOWNORMAL)};
    if result as isize<=32{return Err("无法打开输出目录".into());}Ok(())
}
pub fn recycle(path: &Path) -> Result<(), String> {
    if !path.is_file() { return Ok(()); }
    let mut names = wide(&path.to_string_lossy()); names.push(0);
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE; operation.pFrom = names.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_WANTNUKEWARNING) as u16;
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result != 0 || operation.fAnyOperationsAborted != 0 { return Err(format!("移入回收站失败 {result}")); }
    Ok(())
}
pub fn exclude(window: &tauri::WebviewWindow) -> bool {
    let Ok(h) = window.hwnd() else { return false; };
    (unsafe { SetWindowDisplayAffinity(h.0 as _, WDA_EXCLUDEFROMCAPTURE) != 0 }) && excluded(window)
}
pub fn excluded(window: &tauri::WebviewWindow) -> bool {
    let Ok(h) = window.hwnd() else { return false; };
    let mut affinity = 0;
    unsafe { GetWindowDisplayAffinity(h.0 as _, &mut affinity) != 0 && affinity == WDA_EXCLUDEFROMCAPTURE }
}
/// 移除无边框浮层在 Win11 下的原生圆角阴影、边框与系统背景材质
pub fn strip_overlay_chrome(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::{
        Graphics::Dwm::{
            DwmSetWindowAttribute, DWMSBT_NONE, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
            DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
        },
        UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE,
            SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_CAPTION,
            WS_EX_WINDOWEDGE, WS_POPUP, WS_THICKFRAME,
        },
    };
    let Ok(handle) = window.hwnd() else { return; };
    let hwnd = handle.0 as _;
    unsafe {
        let corner = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            &corner as *const _ as _,
            std::mem::size_of_val(&corner) as u32,
        );
        let border = DWMWA_COLOR_NONE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            &border as *const _ as _,
            std::mem::size_of_val(&border) as u32,
        );
        let backdrop = DWMSBT_NONE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            &backdrop as *const _ as _,
            std::mem::size_of_val(&backdrop) as u32,
        );
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let next_style = (style & !((WS_CAPTION | WS_THICKFRAME) as isize)) | (WS_POPUP as isize);
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next_ex_style = ex_style & !(WS_EX_WINDOWEDGE as isize);
        let mut changed = false;
        if next_style != style {
            SetWindowLongPtrW(hwnd, GWL_STYLE, next_style);
            changed = true;
        }
        if next_ex_style != ex_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex_style);
            changed = true;
        }
        if changed {
            SetWindowPos(
                hwnd,
                ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}
/// 恢复异常小窗
pub fn repair_main_window(window: &tauri::WebviewWindow, default_size: tauri::LogicalSize<f64>) {
    use windows_sys::Win32::UI::{
        HiDpi::GetDpiForWindow,
        WindowsAndMessaging::{
            IsIconic, IsWindowVisible, IsZoomed, SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
        },
    };

    let Ok(handle) = window.hwnd() else {
        return;
    };
    let hwnd = handle.0 as _;
    let mut rect = RECT::default();
    let dpi = unsafe {
        if IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || IsZoomed(hwnd) != 0
            || GetWindowRect(hwnd, &mut rect) == 0
        {
            return;
        }
        GetDpiForWindow(hwnd)
    };
    let tiny_height = default_size.height / 4.0 * (f64::from(dpi) / 96.0);
    if dpi == 0 || f64::from(rect.bottom - rect.top) >= tiny_height {
        return;
    }

    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let area = monitor.work_area();
    let size = default_size.to_physical::<u32>(monitor.scale_factor());
    let width = size.width.min(area.size.width) as i32;
    let height = size.height.min(area.size.height) as i32;
    let x = rect.left.clamp(
        area.position.x,
        area.position.x + area.size.width as i32 - width,
    );
    let y = rect.top.clamp(
        area.position.y,
        area.position.y + area.size.height as i32 - height,
    );
    unsafe {
        SetWindowPos(
            hwnd,
            ptr::null_mut(),
            x,
            y,
            width,
            height,
            SWP_NOACTIVATE | SWP_NOZORDER,
        );
    }
}

pub fn outside(window: &tauri::WebviewWindow, region: Region) -> bool {
    let Ok(h) = window.hwnd() else { return false; };
    let mut r: RECT = unsafe { std::mem::zeroed() };
    if unsafe { GetWindowRect(h.0 as _, &mut r) } == 0 { return false; }
    if r.left < region.x + region.width as i32 && r.right > region.x && r.top < region.y + region.height as i32 && r.bottom > region.y { return false; }
    unsafe {
        let monitor = MonitorFromRect(&r, MONITOR_DEFAULTTONULL);
        let mut info: MONITORINFO = std::mem::zeroed(); info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if monitor.is_null() || GetMonitorInfoW(monitor,&mut info) == 0 { return false; }
        r.left >= info.rcWork.left && r.top >= info.rcWork.top && r.right <= info.rcWork.right && r.bottom <= info.rcWork.bottom
    }
}

/// Windows 原生命名互斥体 + 激活事件，确保仅运行单一实例
pub struct SingleInstance {
    mutex: usize,
    event: Option<usize>,
}

impl SingleInstance {
    pub fn acquire(name: &str) -> Option<Self> {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS},
            System::Threading::{CreateEventW, CreateMutexW, OpenEventW, SetEvent, EVENT_MODIFY_STATE},
            UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY},
        };
        let mutex_name = wide(&format!("Local\\{name}.singleton"));
        let event_name = wide(&format!("Local\\{name}.activate"));
        unsafe {
            let mutex = CreateMutexW(ptr::null(), 0, mutex_name.as_ptr());
            if mutex.is_null() {
                return Some(Self { mutex: 0, event: None });
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                let _ = AllowSetForegroundWindow(ASFW_ANY);
                for _ in 0..5 {
                    let ev = OpenEventW(EVENT_MODIFY_STATE, 0, event_name.as_ptr());
                    if !ev.is_null() {
                        let _ = SetEvent(ev);
                        let _ = CloseHandle(ev);
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                let _ = CloseHandle(mutex);
                return None;
            }
            let event = CreateEventW(ptr::null(), 0, 0, event_name.as_ptr());
            Some(Self {
                mutex: mutex as usize,
                event: (!event.is_null()).then_some(event as usize),
            })
        }
    }

    pub fn on_activate<F: Fn() + Send + 'static>(&mut self, callback: F) {
        let Some(event) = self.event.take() else { return; };
        std::thread::spawn(move || {
            use windows_sys::Win32::{
                Foundation::WAIT_OBJECT_0,
                System::Threading::{WaitForSingleObject, INFINITE},
            };
            let handle = event as *mut _;
            unsafe {
                while WaitForSingleObject(handle, INFINITE) == WAIT_OBJECT_0 {
                    callback();
                }
            }
        });
    }
}

impl Drop for SingleInstance {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::CloseHandle;
        unsafe {
            if let Some(event) = self.event.take() {
                let _ = CloseHandle(event as *mut _);
            }
            if self.mutex != 0 {
                let _ = CloseHandle(self.mutex as *mut _);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    #[test]
    fn single_instance_blocks_second_and_signals_first() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let name = format!("local.lightgif.test.{}.{}", std::process::id(), stamp);
        let mut first = SingleInstance::acquire(&name).expect("first instance should acquire");
        let (tx, rx) = mpsc::channel();
        first.on_activate(move || {
            let _ = tx.send(());
        });

        assert!(SingleInstance::acquire(&name).is_none(), "second instance must be blocked");
        rx.recv_timeout(Duration::from_secs(2)).expect("first instance should be signaled");

        drop(first);
        let third = SingleInstance::acquire(&name);
        assert!(third.is_some(), "should acquire again after first instance drops");
    }
}
