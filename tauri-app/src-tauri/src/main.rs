#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{path::PathBuf,time::{Duration,Instant}};
fn main(){
    unsafe {windows_sys::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(-4isize as _);}
    let args:Vec<String>=std::env::args().collect();
    let result=if args.get(1).is_some_and(|v|v=="--benchmark"){lightgif::benchmark::run(&PathBuf::from(args.get(2).expect("缺少输出目录")))}
        else if args.get(1).is_some_and(|v|v=="--smoke-test"){smoke(PathBuf::from(args.get(2).expect("缺少输出目录")))}
        else{lightgif::run();Ok(())};
    if let Err(error)=result{eprintln!("{error}");std::process::exit(1);}
}
fn smoke(directory:PathBuf)->Result<(),String>{
    std::fs::create_dir_all(&directory).map_err(|e|e.to_string())?;
    let engine=lightgif::recorder::Recorder::new();engine.start(lightgif::model::Region{x:100,y:100,width:200,height:150},15,&directory)?;
    std::thread::sleep(Duration::from_millis(800));engine.pause()?;
    let paused=engine.snapshot();std::thread::sleep(Duration::from_millis(500));let frozen=engine.snapshot();
    if paused.frames!=frozen.frames||paused.elapsed_ms!=frozen.elapsed_ms{return Err("暂停期间仍在采集或计时".into());}
    engine.resume()?;std::thread::sleep(Duration::from_millis(800));engine.stop()?;
    let deadline=Instant::now();while engine.snapshot().status=="saving"{if deadline.elapsed()>Duration::from_secs(15){return Err("保存超时".into());}std::thread::sleep(Duration::from_millis(10));}
    let snapshot=engine.snapshot();let result=engine.take_result().ok_or_else(||snapshot.error.unwrap_or("没有录制结果".into()))?;
    std::fs::copy(&result.path,directory.join("smoke.gif")).map_err(|e|e.to_string())?;
    std::fs::write(directory.join("smoke.json"),serde_json::json!({"durationMs":result.duration_ms,"frames":result.frames,"pausedMs":500,"droppedFrames":snapshot.dropped_frames}).to_string()).map_err(|e|e.to_string())?;Ok(())
}
