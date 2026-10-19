use std::{os::windows::ffi::OsStrExt,path::Path};
use windows_sys::Win32::{Foundation::{HWND,POINT,GlobalFree},UI::Shell::DROPFILES,System::{Memory::{GlobalAlloc,GlobalLock,GlobalUnlock,GMEM_MOVEABLE},DataExchange::{OpenClipboard,CloseClipboard,EmptyClipboard,SetClipboardData,RegisterClipboardFormatW}}};

pub fn copy_text(text:&str,owner:HWND)->Result<(),String>{
    let data=text.encode_utf16().chain(Some(0)).flat_map(u16::to_le_bytes).collect();
    write_clipboard(&[(13,data)],owner)
}
pub fn copy_file(path:&Path,owner:HWND)->Result<(),String>{
    let name:Vec<u16>="Preferred DropEffect".encode_utf16().chain(Some(0)).collect();
    let format=unsafe{RegisterClipboardFormatW(name.as_ptr())};
    if format==0{return Err("无法注册剪贴板格式".into());}
    write_clipboard(&[(15,file_data(path)),(format,1u32.to_le_bytes().to_vec())],owner)
}
fn file_data(path:&Path)->Vec<u8>{
    let header=DROPFILES{pFiles:std::mem::size_of::<DROPFILES>() as u32,pt:POINT{x:0,y:0},fNC:0,fWide:1};
    let mut data=unsafe{std::slice::from_raw_parts((&header as *const DROPFILES).cast(),std::mem::size_of::<DROPFILES>()).to_vec()};
    data.extend(path.as_os_str().encode_wide().chain([0,0]).flat_map(u16::to_le_bytes));
    data
}
fn write_clipboard(formats:&[(u32,Vec<u8>)],owner:HWND)->Result<(),String>{unsafe{
    let mut opened=false;for _ in 0..5{if OpenClipboard(owner)!=0{opened=true;break;}std::thread::sleep(std::time::Duration::from_millis(10));}
    if !opened{return Err("剪贴板正被占用，请重试".into());}
    let result=(||{
        if EmptyClipboard()==0{return Err("无法清空剪贴板".into());}
        for (format,data) in formats{write_block(*format,data)?;}
        Ok(())
    })();
    CloseClipboard();result
}}
fn write_block(format:u32,data:&[u8])->Result<(),String>{unsafe{
    let memory=GlobalAlloc(GMEM_MOVEABLE,data.len());
    if memory.is_null(){return Err("无法分配剪贴板内存".into());}
    let pointer=GlobalLock(memory);if pointer.is_null(){GlobalFree(memory);return Err("无法写入剪贴板".into());}
    std::ptr::copy_nonoverlapping(data.as_ptr(),pointer.cast(),data.len());GlobalUnlock(memory);
    if SetClipboardData(format,memory).is_null(){GlobalFree(memory);return Err("复制失败，请重试".into());}Ok(())
}}

#[cfg(test)] mod tests{
    use super::*;
    #[test] fn file_list_preserves_unicode_and_terminators(){
        let path=Path::new(r"D:\我的录制\演示 🐱.gif");let data=file_data(path);
        let header=unsafe{std::ptr::read_unaligned(data.as_ptr().cast::<DROPFILES>())};
        let (wide,non_client)=(header.fWide,header.fNC);
        assert_eq!(header.pFiles as usize,std::mem::size_of::<DROPFILES>());assert_eq!(wide,1);assert_eq!(non_client,0);
        let units:Vec<u16>=data[header.pFiles as usize..].chunks_exact(2).map(|bytes|u16::from_le_bytes([bytes[0],bytes[1]])).collect();
        assert_eq!(&units[units.len()-2..],&[0,0]);
        assert_eq!(String::from_utf16(&units[..units.len()-2]).unwrap(),path.to_str().unwrap());
    }
}
