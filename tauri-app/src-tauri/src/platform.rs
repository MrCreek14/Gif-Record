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
