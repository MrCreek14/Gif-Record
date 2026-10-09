use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Region { pub x: i32, pub y: i32, pub width: u32, pub height: u32 }
impl Region {
    pub fn valid(self) -> bool { self.width >= 16 && self.height >= 16 && self.width <= 32768 && self.height <= 32768 }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all="camelCase",default)]
pub struct RecordingOptions { pub fps:u32, pub record_cursor:bool, pub optimize_colors:bool }
impl Default for RecordingOptions { fn default()->Self{Self{fps:10,record_cursor:true,optimize_colors:false}} }
impl RecordingOptions {
    pub fn validate(self)->Result<(),String>{if [5,10,15,20,24,30].contains(&self.fps){Ok(())}else{Err("不支持此帧率".into())}}
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize,Default)]
#[serde(tag="kind",rename_all="camelCase")]
pub enum CaptureTarget {
    #[default] Region,
    Window { handle:u64, #[serde(rename="processId")] process_id:u32 },
    Display { id:String },
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct OutputSize { pub width:u32, pub height:u32 }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all="camelCase")]
pub struct CaptureWindow { pub handle:u64, pub process_id:u32, pub title:String, pub region:Region }
#[derive(Clone, Debug, Serialize)]
pub struct CaptureDisplay { pub id:String, pub name:String, pub region:Region, pub current:bool }
#[derive(Clone, Debug, Serialize)]
pub struct CaptureSources { pub windows:Vec<CaptureWindow>, pub displays:Vec<CaptureDisplay> }
#[derive(Clone,Debug,Serialize)]
#[serde(rename_all="camelCase")]
pub struct RecordingPreview { pub path:String,pub name:String,pub width:u32,pub height:u32,pub bytes:u64,pub duration_ms:u64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String, pub path: String, pub name: String, pub created_at: String,
    pub bytes: u64, pub duration_ms: u64,
    #[serde(skip_deserializing, default)] pub thumbnail: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub capture_target:CaptureTarget, pub recording_options:RecordingOptions, pub output_size:Option<OutputSize>, pub recording_warning:Option<String>,
    pub status: String, pub region: Option<Region>, pub last_region: Option<Region>, pub output_dir: String, pub fps: u32,
    pub elapsed_ms: u64, pub frames: u64, pub dropped_frames: u64,
    pub error: Option<String>, pub history: Vec<HistoryEntry>, pub shortcut_warning: Option<String>,
    pub pending_start: bool, pub countdown: Option<u32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionContext { pub bounds: Region, pub region: Option<Region>, pub scale_factor: f64, pub monitors: Vec<Region>, pub moving: bool }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn options_defaults_and_legacy_fps() {
        let options:RecordingOptions=serde_json::from_str("{}").unwrap();
        assert_eq!(options.fps,10);assert!(options.record_cursor);assert!(!options.optimize_colors);
        for fps in [5,10,15,20,24,30] {assert!(RecordingOptions{fps,..options}.validate().is_ok());}
        assert!(RecordingOptions{fps:7,..options}.validate().is_err());
    }
}
