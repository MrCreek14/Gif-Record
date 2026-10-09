use windows_sys::Win32::{Foundation::{HWND,GlobalFree},System::{Memory::{GlobalAlloc,GlobalLock,GlobalUnlock,GMEM_MOVEABLE},DataExchange::{OpenClipboard,CloseClipboard,EmptyClipboard,SetClipboardData}}};

pub fn copy_text(text:&str,owner:HWND)->Result<(),String>{unsafe{
    let wide:Vec<u16>=text.encode_utf16().chain(Some(0)).collect();let memory=GlobalAlloc(GMEM_MOVEABLE,wide.len()*2);
    if memory.is_null(){return Err("无法分配剪贴板内存".into());}
    let pointer=GlobalLock(memory);if pointer.is_null(){GlobalFree(memory);return Err("无法写入剪贴板".into());}
    std::ptr::copy_nonoverlapping(wide.as_ptr(),pointer as *mut u16,wide.len());GlobalUnlock(memory);
    let mut opened=false;for _ in 0..5{if OpenClipboard(owner)!=0{opened=true;break;}std::thread::sleep(std::time::Duration::from_millis(10));}
    if !opened{GlobalFree(memory);return Err("剪贴板正被占用，请重试".into());}
    let success=EmptyClipboard()!=0&&!SetClipboardData(13,memory).is_null();CloseClipboard();
    if !success{GlobalFree(memory);return Err("复制失败，请重试".into());}Ok(())
}}
