use crate::model::{CaptureTarget,CaptureWindow,CaptureDisplay,CaptureSources,Region};
use tauri::Manager;
use windows_sys::Win32::{Foundation::{HWND,LPARAM,RECT},Graphics::Dwm::{DwmGetWindowAttribute,DWMWA_CLOAKED,DWMWA_EXTENDED_FRAME_BOUNDS},UI::WindowsAndMessaging::*};

#[derive(Clone,Copy,Debug,PartialEq)]
pub enum TargetState { Ready(Region),Minimized,Closed }

fn window_region(hwnd:HWND)->Option<Region>{unsafe{
    let mut r:RECT=std::mem::zeroed();
    if DwmGetWindowAttribute(hwnd,DWMWA_EXTENDED_FRAME_BOUNDS as u32,&mut r as *mut _ as _,std::mem::size_of::<RECT>() as u32)!=0 && GetWindowRect(hwnd,&mut r)==0{return None;}
    (r.right>r.left&&r.bottom>r.top).then_some(Region{x:r.left,y:r.top,width:(r.right-r.left) as u32,height:(r.bottom-r.top) as u32})
}}
fn identity_matches(actual:u32,expected:u32)->bool{actual!=0&&actual==expected}
unsafe extern "system" fn collect_window(hwnd:HWND,data:LPARAM)->windows_sys::core::BOOL{
    let list=&mut *(data as *mut Vec<CaptureWindow>);let mut pid=0;GetWindowThreadProcessId(hwnd,&mut pid);
    if pid==std::process::id()||IsWindowVisible(hwnd)==0||IsIconic(hwnd)!=0||(GetWindowLongPtrW(hwnd,GWL_EXSTYLE) as u32&WS_EX_TOOLWINDOW)!=0{return 1;}
    let mut cloaked=0u32;DwmGetWindowAttribute(hwnd,DWMWA_CLOAKED as u32,&mut cloaked as *mut _ as _,4);
    let mut affinity=0u32;GetWindowDisplayAffinity(hwnd,&mut affinity);
    if cloaked!=0||affinity!=0{return 1;}
    let count=GetWindowTextLengthW(hwnd);if count<=0{return 1;}
    let mut title=vec![0u16;(count+1) as usize];let len=GetWindowTextW(hwnd,title.as_mut_ptr(),title.len() as i32);
    if let Some(region)=window_region(hwnd).filter(|r|r.valid()) {list.push(CaptureWindow{handle:hwnd as usize as u64,process_id:pid,title:String::from_utf16_lossy(&title[..len.max(0) as usize]),region});}1
}
pub fn list_sources(app:&tauri::AppHandle)->Result<CaptureSources,String>{
    let mut windows=Vec::new();unsafe{EnumWindows(Some(collect_window),&mut windows as *mut _ as LPARAM);}
    let current=app.get_webview_window("main").and_then(|w|w.current_monitor().ok().flatten());
    let displays=app.available_monitors().map_err(|e|e.to_string())?.into_iter().enumerate().map(|(i,m)|{
        let p=m.position();let s=m.size();CaptureDisplay{id:display_id(p.x,p.y,s.width,s.height),name:format!("显示器 {}",i+1),region:Region{x:p.x,y:p.y,width:s.width,height:s.height},current:current.as_ref().is_some_and(|c|c.position()==p)}
    }).collect();Ok(CaptureSources{windows,displays})
}
fn display_id(x:i32,y:i32,w:u32,h:u32)->String{format!("{x},{y},{w},{h}")}
pub fn resolve_target(target:&CaptureTarget,region:Option<Region>)->Result<TargetState,String>{
    match target {
        CaptureTarget::Region=>region.filter(|r|crate::platform::valid_region(*r)).map(TargetState::Ready).ok_or("请先选择区域".into()),
        CaptureTarget::Display{id}=>crate::platform::display_regions().into_iter().find(|r|display_id(r.x,r.y,r.width,r.height)==*id).map(TargetState::Ready).ok_or("显示器已断开，请重新选择".into()),
        CaptureTarget::Window{handle,process_id}=>unsafe{
            if *handle==0||*handle>9_007_199_254_740_991{return Err("窗口句柄无效".into());}
            let hwnd=*handle as usize as HWND;let mut actual=0;GetWindowThreadProcessId(hwnd,&mut actual);
            if IsWindow(hwnd)==0||!identity_matches(actual,*process_id){return Ok(TargetState::Closed);}
            if actual==std::process::id(){return Err("不能录制本程序窗口".into());}
            let mut affinity=0;GetWindowDisplayAffinity(hwnd,&mut affinity);if affinity!=0{return Err("此窗口不允许屏幕录制".into());}
            if IsIconic(hwnd)!=0{return Ok(TargetState::Minimized);}
            window_region(hwnd).filter(|r|r.valid()).map(TargetState::Ready).ok_or("窗口范围不可用".into())
        }
    }
}
#[cfg(test)]
mod tests {
    #[test] fn target_identity_rejects_reused_handle(){assert!(super::identity_matches(42,42));assert!(!super::identity_matches(43,42));assert!(!super::identity_matches(0,0));}
}
