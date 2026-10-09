//! GDI screen capture. All handles are owned by this struct (RAII) and must be
//! created and used on a single thread. A single DIB is reused for every frame.

use crate::model::{Region,OutputSize};
use std::ffi::c_void;
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, GdiFlush, ReleaseDC,
    SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt, BitBlt, BITMAPINFO, BI_RGB,
    DIB_RGB_COLORS, HALFTONE, SRCCOPY,
    SaveDC,RestoreDC,IntersectClipRect,GetObjectW,BITMAP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics,GetCursorInfo,GetIconInfo,DrawIconEx,CURSORINFO,ICONINFO,CURSOR_SHOWING,DI_NORMAL};

// Virtual-screen metrics (SM_*VIRTUALSCREEN).
const SM_XVIRTUALSCREEN: i32 = 76;
const SM_YVIRTUALSCREEN: i32 = 77;
const SM_CXVIRTUALSCREEN: i32 = 78;
const SM_CYVIRTUALSCREEN: i32 = 79;

/// One captured frame as top-down BGRA bytes.
pub struct CapturedFrame {
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

pub struct ScreenCapture {
    screen_dc: *mut c_void,
    mem_dc: *mut c_void,
    dib: *mut c_void,
    old_obj: *mut c_void,
    bits: *mut u8,
    width: u32,
    height: u32,
    src_x: i32,
    src_y: i32,
    src_w: i32,
    src_h: i32,
    record_cursor: bool,
}

/// A zero limit preserves native pixels; an explicit limit only downsizes.
fn scaled(w: u32, h: u32, max_dimension:u32) -> (u32, u32) {
    let w = w.max(1);
    let h = h.max(1);
    let longest = w.max(h);
    if max_dimension == 0 || longest <= max_dimension {
        return (w, h);
    }
    if w >= h {
        let nh = ((h as u64 * max_dimension as u64) / w as u64).max(1) as u32;
        (max_dimension, nh)
    } else {
        let nw = ((w as u64 * max_dimension as u64) / h as u64).max(1) as u32;
        (nw, max_dimension)
    }
}
pub fn output_size(r:Region,max_dimension:u32)->OutputSize{let (width,height)=scaled(r.width,r.height,max_dimension);OutputSize{width,height}}
fn fit_rect(w:u32,h:u32,ow:u32,oh:u32)->(i32,i32,i32,i32){
    let scale=(ow as f64/w.max(1) as f64).min(oh as f64/h.max(1) as f64);
    let width=(w as f64*scale).round().max(1.0) as i32;let height=(h as f64*scale).round().max(1.0) as i32;
    ((ow as i32-width)/2,(oh as i32-height)/2,width,height)
}
fn cursor_rect(region:Region,output:(u32,u32),position:(i32,i32),hotspot:(u32,u32),icon:(u32,u32))->(i32,i32,i32,i32){
    let (x,y,w,h)=fit_rect(region.width,region.height,output.0,output.1);let scale=w as f64/region.width as f64;
    (x+((position.0-region.x-hotspot.0 as i32) as f64*scale).round() as i32,y+((position.1-region.y-hotspot.1 as i32) as f64*h as f64/region.height as f64).round() as i32,(icon.0 as f64*scale).round().max(1.0) as i32,(icon.1 as f64*scale).round().max(1.0) as i32)
}

impl ScreenCapture {
    pub fn new(region: Region) -> Result<Self, String> {
        Self::new_with_output(region,output_size(region,0),false)
    }
    pub fn new_with_output(region:Region,output:OutputSize,record_cursor:bool)->Result<Self,String>{unsafe{create(region,output,record_cursor)}}
    pub fn set_region(&mut self,region:Region)->Result<(),String>{if !region.valid(){return Err("窗口范围无效".into());}self.src_x=region.x;self.src_y=region.y;self.src_w=region.width as i32;self.src_h=region.height as i32;Ok(())}

    pub fn capture(&mut self) -> Result<CapturedFrame, String> {
        unsafe {
            std::ptr::write_bytes(self.bits,0,self.width as usize*self.height as usize*4);
            let (x,y,w,h)=fit_rect(self.src_w as u32,self.src_h as u32,self.width,self.height);
            let ok = if w == self.src_w && h == self.src_h {
                BitBlt(self.mem_dc,x,y,w,h,self.screen_dc,self.src_x,self.src_y,SRCCOPY)
            } else { StretchBlt(
                self.mem_dc,
                x,
                y,
                w,
                h,
                self.screen_dc,
                self.src_x,
                self.src_y,
                self.src_w,
                self.src_h,
                SRCCOPY,
            ) };
            if ok == 0 {
                return Err("capture: screen copy failed".to_string());
            }
            if self.record_cursor {self.draw_cursor((x,y,w,h));}
            GdiFlush();
            let len = self.width as usize * self.height as usize * 4;
            let slice = std::slice::from_raw_parts(self.bits, len);
            Ok(CapturedFrame {
                width: self.width,
                height: self.height,
                bgra: slice.to_vec(),
            })
        }
    }
    unsafe fn draw_cursor(&self,clip:(i32,i32,i32,i32)){
        let mut cursor:CURSORINFO=std::mem::zeroed();cursor.cbSize=std::mem::size_of::<CURSORINFO>() as u32;
        if GetCursorInfo(&mut cursor)==0||cursor.flags&CURSOR_SHOWING==0{return;}
        self.draw_cursor_info(&cursor,clip);
    }
    unsafe fn draw_cursor_info(&self,cursor:&CURSORINFO,clip:(i32,i32,i32,i32)){
        if !self.record_cursor||cursor.flags&CURSOR_SHOWING==0{return;}
        let mut info:ICONINFO=std::mem::zeroed();if GetIconInfo(cursor.hCursor,&mut info)==0{return;}
        let mut bitmap:BITMAP=std::mem::zeroed();let color=!info.hbmColor.is_null();let handle=if color{info.hbmColor}else{info.hbmMask};
        if GetObjectW(handle,std::mem::size_of::<BITMAP>() as i32,&mut bitmap as *mut _ as _)>0 {
            let region=Region{x:self.src_x,y:self.src_y,width:self.src_w as u32,height:self.src_h as u32};
            let (x,y,w,h)=cursor_rect(region,(self.width,self.height),(cursor.ptScreenPos.x,cursor.ptScreenPos.y),(info.xHotspot,info.yHotspot),(bitmap.bmWidth as u32,(bitmap.bmHeight/if color{1}else{2}) as u32));
            let saved=SaveDC(self.mem_dc);if saved!=0{IntersectClipRect(self.mem_dc,clip.0,clip.1,clip.0+clip.2,clip.1+clip.3);DrawIconEx(self.mem_dc,x,y,cursor.hCursor,w,h,0,std::ptr::null_mut(),DI_NORMAL);RestoreDC(self.mem_dc,saved);}
        }
        if !info.hbmColor.is_null(){DeleteObject(info.hbmColor);}if !info.hbmMask.is_null(){DeleteObject(info.hbmMask);}
    }
}

unsafe fn create(region: Region,output:OutputSize,record_cursor:bool) -> Result<ScreenCapture, String> {
    let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
    let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
    let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
    let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);

    let left = region.x.max(vx);
    let top = region.y.max(vy);
    let right = (region.x + region.width as i32).min(vx + vw);
    let bottom = (region.y + region.height as i32).min(vy + vh);
    if right <= left || bottom <= top {
        return Err("capture: region is outside the virtual screen".to_string());
    }
    let src_w = region.width as i32;
    let src_h = region.height as i32;
    let (out_w, out_h) = (output.width,output.height);

    let screen_dc = GetDC(std::ptr::null_mut());
    if screen_dc.is_null() {
        return Err("capture: GetDC failed".to_string());
    }
    let mem_dc = CreateCompatibleDC(screen_dc);
    if mem_dc.is_null() {
        ReleaseDC(std::ptr::null_mut(), screen_dc);
        return Err("capture: CreateCompatibleDC failed".to_string());
    }

    // Top-down 32bpp BI_RGB DIB: negative height gives origin at top-left.
    let mut bi: BITMAPINFO = std::mem::zeroed();
    bi.bmiHeader.biSize =
        std::mem::size_of::<windows_sys::Win32::Graphics::Gdi::BITMAPINFOHEADER>() as u32;
    bi.bmiHeader.biWidth = out_w as i32;
    bi.bmiHeader.biHeight = -(out_h as i32);
    bi.bmiHeader.biPlanes = 1;
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB as u32;

    let mut bits: *mut c_void = std::ptr::null_mut();
    let dib = CreateDIBSection(
        mem_dc,
        &bi,
        DIB_RGB_COLORS as u32,
        &mut bits,
        std::ptr::null_mut(),
        0,
    );
    if dib.is_null() || bits.is_null() {
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);
        return Err("capture: CreateDIBSection failed".to_string());
    }

    let old_obj = SelectObject(mem_dc, dib);
    if old_obj.is_null() {
        DeleteObject(dib);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);
        return Err("capture: SelectObject failed".to_string());
    }

    SetStretchBltMode(mem_dc, HALFTONE);
    SetBrushOrgEx(mem_dc, 0, 0, std::ptr::null_mut());

    Ok(ScreenCapture {
        screen_dc,
        mem_dc,
        dib,
        old_obj,
        bits: bits as *mut u8,
        width: out_w,
        height: out_h,
        src_x: region.x,
        src_y: region.y,
        src_w,
        src_h,
        record_cursor,
    })
}

impl Drop for ScreenCapture {
    fn drop(&mut self) {
        unsafe {
            if !self.old_obj.is_null() && !self.mem_dc.is_null() {
                SelectObject(self.mem_dc, self.old_obj);
            }
            if !self.dib.is_null() {
                DeleteObject(self.dib);
            }
            if !self.mem_dc.is_null() {
                DeleteDC(self.mem_dc);
            }
            if !self.screen_dc.is_null() {
                ReleaseDC(std::ptr::null_mut(), self.screen_dc);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::scaled;
    #[test]
    fn cursor_disabled_preserves_pixels(){unsafe{
        use windows_sys::Win32::UI::WindowsAndMessaging::{LoadCursorW,IDC_ARROW};
        let region=crate::model::Region{x:0,y:0,width:64,height:64};
        let mut cursor:super::CURSORINFO=std::mem::zeroed();cursor.hCursor=LoadCursorW(std::ptr::null_mut(),IDC_ARROW);cursor.flags=super::CURSOR_SHOWING;cursor.ptScreenPos.x=16;cursor.ptScreenPos.y=16;
        assert!(!cursor.hCursor.is_null());
        for enabled in [false,true]{
            let screen=super::ScreenCapture::new_with_output(region,crate::model::OutputSize{width:64,height:64},enabled).unwrap();
            std::ptr::write_bytes(screen.bits,0,64*64*4);screen.draw_cursor_info(&cursor,(0,0,64,64));super::GdiFlush();
            let pixels=std::slice::from_raw_parts(screen.bits,64*64*4);
            assert_eq!(pixels.iter().any(|value|*value!=0),enabled);
        }
    }}
    #[test]
    fn cursor_hotspot_scaled_and_clipped(){
        let r=crate::model::Region{x:100,y:100,width:1280,height:720};
        assert_eq!(super::cursor_rect(r,(960,540),(100,100),(4,8),(32,32)),(-3,-6,24,24));
        assert_eq!(super::cursor_rect(r,(960,960),(100,100),(4,8),(32,32)),(-3,204,24,24));
    }
    #[test]
    fn window_resize_keeps_canvas() {
        assert_eq!(super::fit_rect(1280,720,960,540),(0,0,960,540));
        assert_eq!(super::fit_rect(720,720,960,540),(210,0,540,540));
        assert_eq!(super::fit_rect(1600,400,960,540),(0,150,960,240));
    }

    #[test]
    fn scaling_caps_longest_edge() {
        assert_eq!(scaled(1920, 1080, 960), (960, 540));
        assert_eq!(scaled(1080, 1920, 960), (540, 960));
        assert_eq!(scaled(540, 1920, 960), (270, 960));
        assert_eq!(scaled(3840,2160,1920),(1920,1080));
        assert_eq!(scaled(3840,2160,1280),(1280,720));
    }

    #[test]
    fn scaling_keeps_small_regions() {
        assert_eq!(scaled(320, 240, 960), (320, 240));
        assert_eq!(scaled(960, 540, 960), (960, 540));
        assert_eq!(scaled(1920,1080,0),(1920,1080));
        assert_eq!(scaled(3840,2160,0),(3840,2160));
    }
}
