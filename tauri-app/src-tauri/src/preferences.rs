use serde::{Deserialize,Serialize};
use std::{fs,path::PathBuf};
use windows_sys::Win32::{Foundation::ERROR_FILE_NOT_FOUND,System::Registry::*};

const RUN_KEY:&str=r"Software\Microsoft\Windows\CurrentVersion\Run";
const VALUE:&str="LightGif";

#[derive(Clone,Copy,Debug,Default,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
pub enum CloseAction { #[default] Ask, Exit, Tray }

#[derive(Clone,Copy,Debug,Default,PartialEq,Serialize,Deserialize)]
#[serde(default,rename_all="camelCase")]
pub struct AppPreferences {
    pub minimize_to_tray:bool,
    pub launch_at_login:bool,
    pub close_action:CloseAction,
}

pub struct PreferencesStore { path:PathBuf, key:String, pub value:AppPreferences }
impl PreferencesStore {
    pub fn load(path:PathBuf,isolated:bool)->Self {
        let key=if isolated{format!(r"Software\LightGif\Tests\{}",std::process::id())}else{RUN_KEY.into()};
        let mut value:AppPreferences=fs::read(&path).ok().and_then(|bytes|serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        value.launch_at_login=read_startup(&key).ok().flatten().is_some_and(|command|Some(command)==startup_command().ok());
        Self{path,key,value}
    }
    pub fn update(&mut self,value:AppPreferences)->Result<(),String>{
        let startup_changed=value.launch_at_login!=self.value.launch_at_login;
        if startup_changed{write_startup(&self.key,value.launch_at_login)?;}
        let saved=(||{
            if let Some(parent)=self.path.parent(){fs::create_dir_all(parent).map_err(|e|e.to_string())?;}
            let temporary=self.path.with_extension("json.tmp");
            fs::write(&temporary,serde_json::to_vec(&value).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
            fs::rename(temporary,&self.path).map_err(|e|e.to_string())
        })();
        if saved.is_err()&&startup_changed{let _=write_startup(&self.key,self.value.launch_at_login);}
        saved?;self.value=value;Ok(())
    }
}
fn wide(value:&str)->Vec<u16>{value.encode_utf16().chain(Some(0)).collect()}
fn startup_command()->Result<String,String>{Ok(format!("\"{}\"",std::env::current_exe().map_err(|e|e.to_string())?.display()))}
fn registry_error(code:u32)->String{format!("更新开机自启失败 {}",std::io::Error::from_raw_os_error(code as i32))}
fn read_startup(key:&str)->Result<Option<String>,String>{
    let key=wide(key);let name=wide(VALUE);let mut size=0;
    unsafe{
        let result=RegGetValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),RRF_RT_REG_SZ,std::ptr::null_mut(),std::ptr::null_mut(),&mut size);
        if result==ERROR_FILE_NOT_FOUND{return Ok(None);}
        if result!=0{return Err(registry_error(result));}
        let mut data=vec![0u16;(size as usize+1)/2];
        let result=RegGetValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),RRF_RT_REG_SZ,std::ptr::null_mut(),data.as_mut_ptr().cast(),&mut size);
        if result!=0{return Err(registry_error(result));}
        Ok(Some(String::from_utf16_lossy(&data[..data.iter().position(|&v|v==0).unwrap_or(data.len())])))
    }
}
fn write_startup(key:&str,enabled:bool)->Result<(),String>{
    let key=wide(key);let name=wide(VALUE);
    unsafe{
        if !enabled{
            let result=RegDeleteKeyValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr());
            return if result==0||result==ERROR_FILE_NOT_FOUND{Ok(())}else{Err(registry_error(result))};
        }
        let mut handle=std::ptr::null_mut();let result=RegCreateKeyW(HKEY_CURRENT_USER,key.as_ptr(),&mut handle);
        if result!=0{return Err(registry_error(result));}RegCloseKey(handle);
        let command=wide(&startup_command()?);
        let result=RegSetKeyValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),REG_SZ,command.as_ptr().cast(),(command.len()*2) as u32);
        if result!=0{return Err(registry_error(result));}Ok(())
    }
}

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn defaults_and_persistence(){
        let root=std::env::temp_dir().join(format!("lightgif-preferences-{}",std::process::id()));
        let path=root.join("preferences.json");let mut store=PreferencesStore::load(path.clone(),true);
        assert_eq!(store.value,AppPreferences::default());
        let value=AppPreferences{minimize_to_tray:true,close_action:CloseAction::Tray,..Default::default()};
        store.update(value).unwrap();assert_eq!(PreferencesStore::load(path,true).value,value);
        fs::remove_dir_all(root).unwrap();
    }
    #[test] fn startup_registry_round_trip(){
        let key=format!(r"Software\LightGif\Tests\Startup-{}",std::process::id());
        assert!(read_startup(&key).unwrap().is_none());
        write_startup(&key,true).unwrap();assert_eq!(read_startup(&key).unwrap(),Some(startup_command().unwrap()));
        write_startup(&key,false).unwrap();assert!(read_startup(&key).unwrap().is_none());
        unsafe{RegDeleteTreeW(HKEY_CURRENT_USER,wide(&key).as_ptr());}
    }
    #[test] fn failed_save_restores_startup(){
        let root=std::env::temp_dir().join(format!("lightgif-preferences-failure-{}",std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let key=format!(r"Software\LightGif\Tests\FailedSave-{}",std::process::id());
        let mut store=PreferencesStore{path:root.clone(),key:key.clone(),value:AppPreferences::default()};
        assert!(store.update(AppPreferences{launch_at_login:true,..Default::default()}).is_err());
        assert!(!store.value.launch_at_login);assert!(read_startup(&key).unwrap().is_none());
        unsafe{RegDeleteTreeW(HKEY_CURRENT_USER,wide(&key).as_ptr());}fs::remove_dir(root).unwrap();
    }
}
