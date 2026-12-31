use crate::model::{HistoryEntry,RecordingPreview};
use base64::Engine;
use std::{fs, io::{BufReader, Cursor, Read, Seek}, path::{Path,PathBuf}, collections::{HashMap,HashSet}};

pub struct HistoryStore { path: PathBuf, pub entries: Vec<HistoryEntry> }
impl HistoryStore {
    pub fn load(path: PathBuf, legacy: &Path) -> Self {
        let existed = path.is_file();
        let mut entries: Vec<HistoryEntry> = fs::read(&path).ok().and_then(|v|serde_json::from_slice(&v).ok()).unwrap_or_default();
        if !existed {
            if let Ok(data) = fs::read(legacy.join("recent-recordings.json")) {
                if let Ok(items) = serde_json::from_slice::<serde_json::Value>(&data) {
                    for item in items.as_array().into_iter().flatten() {
                        if let Some(file) = item.get("Path").and_then(|v|v.as_str()) {
                            let p = Path::new(file);
                            if let Some(entry) = make_entry(p, gif_duration_ms(p)) { entries.push(entry); }
                        }
                    }
                }
            }
            if let Ok(files) = fs::read_dir(legacy.join("Recordings")) {
                for file in files.flatten() {
                    let p = file.path();
                    if let Some(entry) = make_entry(&p, gif_duration_ms(&p)) { entries.push(entry); }
                }
            }
        }
        entries.sort_by(|a,b|b.created_at.cmp(&a.created_at));
        let mut seen = HashSet::new();
        entries.retain(|e|Path::new(&e.path).is_file() && seen.insert(e.path.to_lowercase()));
        let value = Self { path, entries }; let _ = value.save(); value
    }
    pub fn save(&self) -> Result<(),String> {
        if let Some(parent) = self.path.parent() { fs::create_dir_all(parent).map_err(|e|e.to_string())?; }
        let temporary = self.path.with_extension("json.tmp");
        let data = serde_json::to_vec(&self.entries).map_err(|e|e.to_string())?;
        fs::write(&temporary,data).map_err(|e|e.to_string())?;
        fs::rename(&temporary,&self.path).map_err(|e|e.to_string())
    }
    pub fn add(&mut self, path: &Path, duration: u64) -> Result<(),String> {
        let entry = make_entry(path,duration).ok_or("无法读取录制文件")?;
        self.entries.retain(|e| !e.path.eq_ignore_ascii_case(&entry.path)); self.entries.insert(0,entry); self.save()
    }
    /// 同步目录文件
    pub fn refresh(&mut self, output:&Path)->Result<(),String> {
        let before=self.entries.len();
        self.entries.retain(|e|Path::new(&e.path).is_file());
        let mut changed=before!=self.entries.len();
        let mut positions:HashMap<String,usize>=self.entries.iter().enumerate().map(|(i,e)|(e.path.to_lowercase(),i)).collect();
        if let Ok(files)=fs::read_dir(output) {
            for file in files.flatten() {
                let Some(mut entry)=make_entry(&file.path(),0) else{continue;};
                let key=entry.path.to_lowercase();
                if let Some(&index)=positions.get(&key) {
                    let existing=&self.entries[index];
                    if existing.bytes==entry.bytes&&existing.created_at==entry.created_at&&existing.name==entry.name{
                        if existing.duration_ms==0&&existing.bytes>=13{
                            let duration=gif_duration_ms(Path::new(&existing.path));
                            if duration>0{
                                self.entries[index].duration_ms=duration;
                                changed=true;
                            }
                        }
                        continue;
                    }
                    entry.duration_ms=gif_duration_ms(Path::new(&entry.path));
                    entry.id=existing.id.clone();
                    self.entries[index]=entry;
                }else{
                    entry.duration_ms=gif_duration_ms(Path::new(&entry.path));
                    positions.insert(key,self.entries.len());
                    self.entries.push(entry);
                }
                changed=true;
            }
        }
        if changed {
            self.entries.sort_by(|a,b|b.created_at.cmp(&a.created_at));
            self.save()?;
        }
        Ok(())
    }
    /// 仅返回当前输出目录下的录制记录（保留索引中其他目录的时长元数据）
    pub fn entries_for(&self, output: &Path) -> Vec<HistoryEntry> {
        let resolved = fs::canonicalize(output).unwrap_or_else(|_| output.to_path_buf());
        let target = norm_dir_str(&resolved.to_string_lossy());
        self.entries
            .iter()
            .filter(|e| {
                Path::new(&e.path)
                    .parent()
                    .is_some_and(|parent| norm_dir_str(&parent.to_string_lossy()) == target)
            })
            .cloned()
            .collect()
    }
    pub fn resolve(&self, id: &str) -> Result<PathBuf,String> {
        self.entries.iter().find(|e|e.id == id).map(|e|PathBuf::from(&e.path)).ok_or("录制记录已不存在".into())
    }
    pub fn preview(&self,id:&str)->Result<RecordingPreview,String>{
        let path=self.resolve(id)?;let file=fs::File::open(&path).map_err(|_|"文件已不存在或无法读取")?;
        let bytes=file.metadata().map_err(|e|e.to_string())?.len();
        let decoder=gif::DecodeOptions::new().read_info(file).map_err(|_|"无法读取 GIF 文件")?;
        let entry=self.entries.iter().find(|e|e.id==id).ok_or("记录已不存在")?;
        Ok(RecordingPreview{path:display_path(&fs::canonicalize(path).map_err(|e|e.to_string())?.to_string_lossy()),name:entry.name.clone(),width:decoder.width().into(),height:decoder.height().into(),bytes,duration_ms:entry.duration_ms})
    }
    /// 按需解码缩略图
    pub fn thumbnail(&self,id:&str) -> Result<Option<String>,String> {
        let path=self.resolve(id)?;Ok(thumbnail(&path))
    }
    /// 重命名录制文件并同步记录
    pub fn rename(&mut self,id:&str,new_name:&str) -> Result<(),String> {
        let old=self.resolve(id)?;
        let clean=new_name.trim();
        if clean.is_empty(){return Err("名称不能为空".into());}
        if clean.chars().count()>80{return Err("名称过长".into());}
        if clean.chars().any(|c| "\\/:*?\"<>|".contains(c)){return Err("名称包含非法字符 \\ / : * ? \" < > |".into());}
        let stem=clean.rsplit_once('.').filter(|(_,ext)|ext.eq_ignore_ascii_case("gif")).map_or(clean,|(head,_)|head).trim();
        if stem.is_empty(){return Err("名称不能为空".into());}
        let file_name=format!("{stem}.gif");
        let parent=old.parent().ok_or("路径无效")?;
        let target=parent.join(&file_name);
        if target!=old {
            let same_case_insensitive=target.to_string_lossy().eq_ignore_ascii_case(&old.to_string_lossy());
            if !same_case_insensitive && target.exists(){return Err("同名文件已存在".into());}
            std::fs::rename(&old,&target).map_err(|e|format!("重命名失败 {e}"))?;
        }
        let entry=self.entries.iter_mut().find(|e|e.id==id).ok_or("录制记录已不存在")?;
        entry.path=display_path(&target.to_string_lossy());entry.name=file_name;
        self.save()
    }
    pub fn remove(&mut self,id:&str) -> Result<(),String> { self.entries.retain(|e|e.id != id); self.save() }
    pub fn prune(&mut self) { let before=self.entries.len(); self.entries.retain(|e|Path::new(&e.path).is_file()); if before!=self.entries.len(){let _=self.save();} }
}
fn make_entry(path:&Path,duration:u64)->Option<HistoryEntry> {
    if !path.extension()?.eq_ignore_ascii_case("gif") { return None; }
    let path=fs::canonicalize(path).ok()?; let metadata=fs::metadata(&path).ok()?;
    if !metadata.is_file(){return None;}
    let clean=display_path(&path.to_string_lossy());
    let mut hash=14695981039346656037u64; for b in clean.to_lowercase().bytes(){hash^=u64::from(b);hash=hash.wrapping_mul(1099511628211);}
    let date: chrono::DateTime<chrono::Utc> = metadata.modified().ok()?.into();
    Some(HistoryEntry{id:format!("{hash:x}"),name:path.file_name()?.to_string_lossy().into(),path:clean,created_at:date.to_rfc3339(),bytes:metadata.len(),duration_ms:duration,thumbnail:None})
}
fn display_path(path:&str)->String {
    if let Some(unc)=path.strip_prefix("\\\\?\\UNC\\") { return format!("\\\\{unc}"); }
    path.strip_prefix("\\\\?\\").unwrap_or(path).to_string()
}
fn norm_dir_str(text:&str)->String {
    let clean=display_path(text).replace('/',"\\");
    let trimmed=clean.trim_end_matches('\\');
    let bytes=trimmed.as_bytes();
    let normalized=if bytes.len()==2&&bytes[1]==b':'{format!("{trimmed}\\")}else{trimmed.to_string()};
    normalized.to_lowercase()
}
fn skip_sub_blocks<R:Read+Seek>(r:&mut BufReader<R>)->bool{
    let mut len=[0u8;1];
    loop{
        if r.read_exact(&mut len).is_err(){return false;}
        if len[0]==0{return true;}
        if r.seek_relative(i64::from(len[0])).is_err(){return false;}
    }
}
fn gif_duration_from_reader<R:Read+Seek>(r:&mut BufReader<R>)->u64{
    let mut header=[0u8;13];
    if r.read_exact(&mut header).is_err(){return 0;}
    if &header[..6]!=b"GIF87a"&&&header[..6]!=b"GIF89a"{return 0;}
    if (header[10]&0x80)!=0{
        let gct=3i64*(1i64<<((header[10]&0x07)+1));
        if r.seek_relative(gct).is_err(){return 0;}
    }
    let mut total_ms=0u64;
    let mut delay_cs:Option<u16>=None;
    let mut tag=[0u8;1];
    loop{
        if r.read_exact(&mut tag).is_err(){break;}
        match tag[0]{
            0x3B=>break,
            0x21=>{
                let mut label=[0u8;1];
                if r.read_exact(&mut label).is_err(){break;}
                if label[0]==0xF9{
                    let mut size=[0u8;1];
                    if r.read_exact(&mut size).is_err(){break;}
                    if size[0]==4{
                        let mut gce=[0u8;4];
                        if r.read_exact(&mut gce).is_err(){break;}
                        delay_cs=Some(u16::from_le_bytes([gce[1],gce[2]]));
                    }else if size[0]>0&&r.seek_relative(i64::from(size[0])).is_err(){break;}
                    if !skip_sub_blocks(r){break;}
                }else if !skip_sub_blocks(r){break;}
            }
            0x2C=>{
                let mut desc=[0u8;9];
                if r.read_exact(&mut desc).is_err(){break;}
                if (desc[8]&0x80)!=0{
                    let lct=3i64*(1i64<<((desc[8]&0x07)+1));
                    if r.seek_relative(lct).is_err(){break;}
                }
                let mut lzw=[0u8;1];
                if r.read_exact(&mut lzw).is_err(){break;}
                if !skip_sub_blocks(r){break;}
                let d=delay_cs.take().unwrap_or(0);
                total_ms=total_ms.saturating_add(if d<2{100}else{u64::from(d)*10});
            }
            _=>break,
        }
    }
    total_ms
}
fn gif_duration_ms(path:&Path)->u64{
    let Ok(file)=fs::File::open(path) else{return 0;};
    let mut reader=BufReader::with_capacity(64*1024,file);
    gif_duration_from_reader(&mut reader)
}
fn thumbnail(path:&Path)->Option<String> {
    let file=fs::File::open(path).ok()?;
    let mut reader=gif::DecodeOptions::new(); reader.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder=reader.read_info(file).ok()?;
    let frame=decoder.read_next_frame().ok()??;
    let image=image::RgbaImage::from_raw(frame.width.into(),frame.height.into(),frame.buffer.to_vec())?;
    let resized=image::DynamicImage::ImageRgba8(image).thumbnail(160,90);
    let mut bytes=Cursor::new(Vec::new()); resized.write_to(&mut bytes,image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}",base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())))
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn refresh_imports_gifs_and_preserves_history(){
        let dir=std::env::temp_dir().join(format!("lightgif-scan-{}",std::process::id()));
        let output=dir.join("recordings");fs::create_dir_all(&output).unwrap();
        let original=output.join("recorded.gif");fs::write(&original,b"GIF89a").unwrap();
        let external=dir.join("outside.gif");fs::write(&external,b"GIF89a").unwrap();
        let index=dir.join("history.json");let legacy=dir.join("missing");
        let mut store=HistoryStore::load(index.clone(),&legacy);
        store.add(&original,120).unwrap();store.add(&external,80).unwrap();
        let recorded_id=store.entries.iter().find(|e|e.duration_ms==120).unwrap().id.clone();
        let imported=output.join("imported.GiF");
        let mut stream=crate::recorder::GifStream::new(Vec::new(),4,3).unwrap();
        stream.push(crate::palette::quantize_bgra(&[0;48],4,3,false).unwrap(),0).unwrap();
        fs::write(&imported,stream.finish(100).unwrap()).unwrap();
        fs::write(output.join("ignored.txt"),b"text").unwrap();
        fs::write(output.join("unfinished.gif.tmp"),b"GIF89a").unwrap();
        fs::create_dir(output.join("folder.gif")).unwrap();
        fs::create_dir(output.join("nested")).unwrap();fs::write(output.join("nested/hidden.gif"),b"GIF89a").unwrap();
        store.refresh(&output).unwrap();
        assert_eq!(store.entries.len(),3);
        assert_eq!(store.entries.iter().find(|e|e.id==recorded_id).unwrap().duration_ms,120);
        assert!(store.entries.windows(2).all(|pair|pair[0].created_at>=pair[1].created_at));
        let entry=store.entries.iter().find(|e|e.name=="imported.GiF").unwrap();
        assert!(entry.thumbnail.is_none());assert_eq!(store.preview(&entry.id).unwrap().width,4);
        assert!(store.thumbnail(&entry.id).unwrap().is_some());
        let saved=fs::metadata(&index).unwrap().modified().unwrap();
        store.refresh(&output).unwrap();assert_eq!(store.entries.len(),3);
        assert_eq!(fs::metadata(&index).unwrap().modified().unwrap(),saved);
        assert_eq!(HistoryStore::load(index,&legacy).entries.len(),3);
        store.rename(&recorded_id,"renamed").unwrap();store.refresh(&output).unwrap();
        let renamed=store.entries.iter().find(|e|e.id==recorded_id).unwrap();
        assert_eq!(renamed.name,"renamed.gif");assert_eq!(renamed.duration_ms,120);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn refresh_tracks_replaced_renamed_and_removed_files(){
        let dir=std::env::temp_dir().join(format!("lightgif-rescan-{}",std::process::id()));fs::create_dir_all(&dir).unwrap();
        let path=dir.join("original.gif");fs::write(&path,b"GIF89a").unwrap();
        let mut store=HistoryStore::load(dir.join("history.json"),&dir.join("missing"));store.add(&path,120).unwrap();
        fs::write(&path,b"GIF89a-changed").unwrap();store.refresh(&dir).unwrap();
        assert_eq!(store.entries.len(),1);assert_eq!(store.entries[0].bytes,14);assert_eq!(store.entries[0].duration_ms,0);
        let renamed=dir.join("renamed.gif");fs::rename(&path,&renamed).unwrap();store.refresh(&dir).unwrap();
        assert_eq!(store.entries.len(),1);assert_eq!(store.entries[0].name,"renamed.gif");
        fs::remove_file(renamed).unwrap();store.refresh(&dir).unwrap();assert!(store.entries.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn refresh_accepts_directory_created_later(){
        let dir=std::env::temp_dir().join(format!("lightgif-late-scan-{}",std::process::id()));
        let output=dir.join("recordings");let mut store=HistoryStore::load(dir.join("history.json"),&dir.join("missing"));
        store.refresh(&output).unwrap();assert!(store.entries.is_empty());
        fs::create_dir_all(&output).unwrap();fs::write(output.join("later.gif"),b"GIF89a").unwrap();
        store.refresh(&output).unwrap();assert_eq!(store.entries.len(),1);fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn preview_requires_registered_existing_gif(){
        let dir=std::env::temp_dir().join(format!("lightgif-preview-{}",std::process::id()));fs::create_dir_all(&dir).unwrap();
        let path=dir.join("test.gif");let mut stream=crate::recorder::GifStream::new(Vec::new(),4,3).unwrap();stream.push(crate::palette::quantize_bgra(&[0;48],4,3,false).unwrap(),0).unwrap();fs::write(&path,stream.finish(100).unwrap()).unwrap();
        let mut store=HistoryStore::load(dir.join("data.json"),&dir.join("missing"));store.add(&path,100).unwrap();let id=store.entries[0].id.clone();
        assert!(store.preview("unknown").is_err());let preview=store.preview(&id).unwrap();assert_eq!((preview.width,preview.height),(4,3));
        fs::write(&path,b"invalid").unwrap();assert!(store.preview(&id).is_err());fs::remove_file(&path).unwrap();assert!(store.preview(&id).is_err());fs::remove_dir_all(dir).unwrap();
    }
    #[test] fn windows_paths_preserve_roots(){assert_eq!(display_path(r"\\?\UNC\server\share\a.gif"),r"\\server\share\a.gif");assert_eq!(display_path(r"\\?\D:\a.gif"),r"D:\a.gif");}
    #[test] fn corrupt_and_missing_history(){let dir=std::env::temp_dir().join(format!("lightgif-history-{}",std::process::id()));fs::create_dir_all(&dir).unwrap();fs::write(dir.join("data.json"),b"invalid").unwrap();let store=HistoryStore::load(dir.join("data.json"),&dir.join("missing"));assert!(store.entries.is_empty());fs::remove_file(dir.join("data.json")).unwrap();fs::remove_dir(dir).unwrap();}
    #[test] fn rename_updates_file_and_entry(){
        let dir=std::env::temp_dir().join(format!("lightgif-rename-{}",std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let original=dir.join("old.gif");std::fs::write(&original,b"GIF89a").unwrap();
        let mut store=HistoryStore::load(dir.join("data.json"),&dir.join("missing"));
        store.add(&original,120).unwrap();
        let id=store.entries[0].id.clone();
        store.rename(&id,"产品演示").unwrap();
        assert!(dir.join("产品演示.gif").is_file());
        assert!(!original.exists());
        let entry=store.entries.iter().find(|e|e.id==id).unwrap();
        assert_eq!(entry.name,"产品演示.gif");
        assert!(entry.path.ends_with("产品演示.gif"));
        // 不覆盖已有文件
        let other=dir.join("other.gif");std::fs::write(&other,b"x").unwrap();
        store.add(&other,60).unwrap();
        let other_id=store.entries[0].id.clone();
        assert!(store.rename(&other_id,"产品演示").is_err());
        assert!(other.exists());
        // 非法名称、空名称与仅扩展名
        assert!(store.rename(&id,"bad/name").is_err());
        assert!(store.rename(&id,"   ").is_err());
        assert!(store.rename(&id,".gif").is_err());
        // 混合大小写后缀与仅改大小写
        store.rename(&id,"Mixed.Gif").unwrap();
        assert_eq!(store.entries.iter().find(|e|e.id==id).unwrap().name,"Mixed.gif");
        store.rename(&id,"mixed").unwrap();
        assert_eq!(store.entries.iter().find(|e|e.id==id).unwrap().name,"mixed.gif");
        // 保留 gif 后缀且重命名后的文件仍存在
        assert!(store.rename(&id,"final").is_ok());
        assert!(dir.join("final.gif").is_file());
        let _=std::fs::remove_dir_all(&dir);
    }
    #[test] fn entries_for_filters_by_output_directory(){
        let root=std::env::temp_dir().join(format!("lightgif-dir-filter-{}",std::process::id()));
        let dir_a=root.join("FolderA");
        let dir_b=root.join("FolderB");
        let nested=dir_a.join("Sub");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir_all(&dir_b).unwrap();
        let file_a=dir_a.join("a.gif");fs::write(&file_a,b"GIF89a").unwrap();
        let file_b=dir_b.join("b.gif");fs::write(&file_b,b"GIF89a").unwrap();
        let file_nested=nested.join("n.gif");fs::write(&file_nested,b"GIF89a").unwrap();
        let mut store=HistoryStore::load(root.join("history.json"),&root.join("missing"));
        store.add(&file_a,120).unwrap();
        store.add(&file_b,240).unwrap();
        store.add(&file_nested,360).unwrap();
        assert_eq!(store.entries.len(),3);
        let a_list=store.entries_for(&dir_a);
        assert_eq!(a_list.len(),1);
        assert_eq!(a_list[0].name,"a.gif");
        assert_eq!(a_list[0].duration_ms,120);
        // 大小写与尾部斜杠不敏感
        let a_alt=PathBuf::from(format!("{}\\",dir_a.to_string_lossy().to_lowercase()));
        assert_eq!(store.entries_for(&a_alt).len(),1);
        let b_list=store.entries_for(&dir_b);
        assert_eq!(b_list.len(),1);
        assert_eq!(b_list[0].name,"b.gif");
        assert_eq!(b_list[0].duration_ms,240);
        assert!(store.entries_for(&root.join("Missing")).is_empty());
        let _=std::fs::remove_dir_all(&root);
    }
    #[test] fn refresh_reads_and_backfills_gif_duration(){
        let dir=std::env::temp_dir().join(format!("lightgif-duration-{}",std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path=dir.join("anim.gif");
        let mut stream=crate::recorder::GifStream::new(Vec::new(),4,3).unwrap();
        let frame=crate::palette::quantize_bgra(&[0;48],4,3,false).unwrap();
        stream.push(frame.clone(),0).unwrap();
        stream.push(frame,120).unwrap();
        fs::write(&path,stream.finish(370).unwrap()).unwrap();
        let index=dir.join("history.json");
        let mut store=HistoryStore::load(index.clone(),&dir.join("missing"));
        // 模拟旧索引中 duration_ms 为 0 的已导入记录
        store.add(&path,0).unwrap();
        assert_eq!(store.entries[0].duration_ms,0);
        store.refresh(&dir).unwrap();
        assert_eq!(store.entries[0].duration_ms,370);
        let saved=fs::metadata(&index).unwrap().modified().unwrap();
        store.refresh(&dir).unwrap();
        assert_eq!(fs::metadata(&index).unwrap().modified().unwrap(),saved);
        // 新发现的 GIF 也直接解析时长，并按浏览器规则将 <2cs 钳制为 100ms
        let second=dir.join("fresh.gif");
        let mut frame2=crate::palette::quantize_bgra(&[0;48],4,3,false).unwrap();
        frame2.delay=0;
        let mut enc=gif::Encoder::new(Vec::new(),4,3,&[]).unwrap();
        enc.write_frame(&frame2).unwrap();
        fs::write(&second,enc.into_inner().unwrap()).unwrap();
        store.refresh(&dir).unwrap();
        assert_eq!(store.entries.iter().find(|e|e.name=="fresh.gif").unwrap().duration_ms,100);
        let _=std::fs::remove_dir_all(&dir);
    }
}
