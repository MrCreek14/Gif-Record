use crate::model::Region;
const MARGIN:i32=8;
const GAP:i32=8;
pub fn contained(region:Region,bounds:Region)->bool{region.valid()&&region.x>=bounds.x&&region.y>=bounds.y&&i64::from(region.x)+i64::from(region.width)<=i64::from(bounds.x)+i64::from(bounds.width)&&i64::from(region.y)+i64::from(region.height)<=i64::from(bounds.y)+i64::from(bounds.height)}
fn overlaps(x:i32,y:i32,w:i32,h:i32,region:Region)->bool{x<region.x+region.width as i32&&x+w>region.x&&y<region.y+region.height as i32&&y+h>region.y}
/// 录制边框外环
pub fn frame_rect(region:Region,margin:i32)->Region{Region{x:region.x-margin,y:region.y-margin,width:region.width+(margin*2) as u32,height:region.height+(margin*2) as u32}}
/// 查找包含物理点的显示器
pub fn monitor_at(point:(i32,i32),monitors:&[Region])->Option<Region>{monitors.iter().copied().find(|m|point.0>=m.x&&point.0<m.x+m.width as i32&&point.1>=m.y&&point.1<m.y+m.height as i32)}
/// 查找包含选区的显示器
pub fn monitor_for_region(region:Region,monitors:&[Region])->Option<Region>{
    let center=(region.x+region.width as i32/2,region.y+region.height as i32/2);
    if let Some(m)=monitor_at(center,monitors){return Some(m);}
    if let Some((best,_))=monitors.iter().copied().map(|m|{let w=(region.x+region.width as i32).min(m.x+m.width as i32)-region.x.max(m.x);let h=(region.y+region.height as i32).min(m.y+m.height as i32)-region.y.max(m.y);(m,w.max(0)*h.max(0))}).filter(|(_,area)|*area>0).max_by_key(|(_,area)|*area){return Some(best);}
    monitors.iter().copied().min_by_key(|m|{let dx=i64::from(center.0-(m.x+m.width as i32/2));let dy=i64::from(center.1-(m.y+m.height as i32/2));dx*dx+dy*dy})
}
/// 在显示器内停靠控制条：下方、上方、右侧、左侧，均不覆盖选区
pub fn place(region:Region,size:(i32,i32),monitor:Region)->Option<(i32,i32)>{
    let(w,h)=size;
    let left=monitor.x+MARGIN;let top=monitor.y+MARGIN;
    let right=monitor.x+monitor.width as i32-MARGIN;let bottom=monitor.y+monitor.height as i32-MARGIN;
    if w<=0||h<=0||w>right-left||h>bottom-top{return None;}
    let max_x=right-w;let max_y=bottom-h;
    let centered_x=(region.x+(region.width as i32-w)/2).clamp(left,max_x);
    let centered_y=(region.y+(region.height as i32-h)/2).clamp(top,max_y);
    let candidates=[(centered_x,region.y+region.height as i32+GAP),(centered_x,region.y-h-GAP),(region.x+region.width as i32+GAP,centered_y),(region.x-w-GAP,centered_y)];
    for(x,y)in candidates{let x=x.clamp(left,max_x);let y=y.clamp(top,max_y);if !overlaps(x,y,w,h,region){return Some((x,y));}}
    None
}
pub fn countdown_place(region:Region,size:(i32,i32),monitor:Region)->(i32,i32){place(region,size,monitor).unwrap_or((monitor.x+(monitor.width as i32-size.0).max(0)/2,monitor.y+(monitor.height as i32-size.1).max(0)/2))}
/// 录制内浮条位置
pub fn floating_place(size:(i32,i32),monitor:Region)->(i32,i32){
    let x=monitor.x+(monitor.width as i32-size.0).max(0)/2;
    let y=monitor.y+MARGIN.min((monitor.height as i32-size.1).max(0));
    (x,y)
}
#[cfg(test)] mod tests {use super::*;
#[test]fn negative_screen(){let b=Region{x:-1920,y:-100,width:3840,height:1180};assert!(contained(Region{x:-1800,y:0,width:320,height:200},b));assert!(!contained(Region{x:-2000,y:0,width:320,height:200},b));}
const MONITOR:Region=Region{x:0,y:0,width:1920,height:1080};
#[test]fn chip_prefers_below_center(){assert_eq!(place(Region{x:100,y:100,width:400,height:300},(360,64),MONITOR),Some((120,408)));}
#[test]fn chip_flips_above_near_bottom(){assert_eq!(place(Region{x:100,y:900,width:400,height:150},(360,64),MONITOR),Some((120,828)));}
#[test]fn chip_uses_physical_outer_height_above_bottom_region(){
    let monitor=Region{x:0,y:0,width:2560,height:1390};
    let region=Region{x:100,y:1200,width:400,height:150};
    // 125% DPI 下旧控制条内容高 80，含隐形边框的外框高 90。
    let size=(543,90);let(x,y)=place(region,size,monitor).unwrap();
    assert_eq!(y,1102);assert!(y+size.1<=region.y-GAP);
    assert!(contained(Region{x,y,width:size.0 as u32,height:size.1 as u32},monitor));
}
#[test]fn chip_bottom_placement_stays_outside_at_multiple_scales(){
    for scale in [1.0_f64,1.25,1.5,2.0]{
        for monitor_x in [0,-2560]{
            let monitor=Region{x:monitor_x,y:-100,width:2560,height:1390};
            let size=((420.0*scale).ceil() as i32,(96.0*scale).ceil() as i32);
            let top=(139.0*scale).ceil() as i32;
            let region=Region{x:monitor_x+329,y:monitor.y+top,width:2029,height:monitor.height-top as u32};
            let(x,y)=place(region,size,monitor).unwrap();
            assert!(!overlaps(x,y,size.0,size.1,region));
            assert!(contained(Region{x,y,width:size.0 as u32,height:size.1 as u32},monitor));
        }
    }
}
#[test]fn chip_cannot_fit_in_too_small_work_area(){assert_eq!(place(Region{x:20,y:20,width:20,height:20},(420,64),Region{x:0,y:0,width:400,height:300}),None);}
#[test]fn chip_moves_to_side_when_full_height(){assert_eq!(place(Region{x:400,y:0,width:200,height:1080},(360,64),MONITOR),Some((608,508)));}
#[test]fn chip_clamps_into_negative_monitor(){let monitor=Region{x:-1920,y:0,width:1920,height:1080};assert_eq!(place(Region{x:-1900,y:100,width:100,height:300},(360,64),monitor),Some((-1912,408)));}
#[test]fn chip_hidden_when_region_covers_monitor(){assert_eq!(place(Region{x:0,y:0,width:1920,height:1080},(360,64),MONITOR),None);}
#[test]fn fullscreen_countdown_placement(){let monitor=Region{x:-1920,y:-100,width:1920,height:1080};assert_eq!(countdown_place(monitor,(420,64),monitor),(-1170,408));}
#[test]fn floating_controls_fit_work_area_at_multiple_scales(){
    for scale in [1.0_f64,1.25,1.5,2.0]{
        let monitor=Region{x:-2560,y:-100,width:2560,height:1390};
        let size=((420.0*scale).ceil() as i32,(96.0*scale).ceil() as i32);
        let(x,y)=floating_place(size,monitor);
        assert_eq!(y,monitor.y+MARGIN);
        assert!(contained(Region{x,y,width:size.0 as u32,height:size.1 as u32},monitor));
    }
}
#[test]fn frame_ring_sits_outside_region(){assert_eq!(frame_rect(Region{x:-1920,y:-100,width:200,height:150},3),Region{x:-1923,y:-103,width:206,height:156});}
#[test]fn monitor_lookup_prefers_center_then_overlap(){let monitors=[Region{x:-1920,y:0,width:1920,height:1080},Region{x:0,y:0,width:1920,height:1080}];assert_eq!(monitor_for_region(Region{x:100,y:100,width:100,height:100},&monitors),Some(monitors[1]));assert_eq!(monitor_for_region(Region{x:-1500,y:50,width:100,height:100},&monitors),Some(monitors[0]));assert_eq!(monitor_for_region(Region{x:-2400,y:50,width:200,height:100},&monitors),Some(monitors[0]));}
#[test]fn monitor_point_lookup_hits_seam_right(){let monitors=[Region{x:-1920,y:0,width:1920,height:1080},Region{x:0,y:0,width:1920,height:1080}];assert_eq!(monitor_at((0,500),&monitors),Some(monitors[1]));assert_eq!(monitor_at((-1920,500),&monitors),Some(monitors[0]));assert_eq!(monitor_at((1920,500),&monitors),None);}
}
