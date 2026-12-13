use std::{env, path::PathBuf, process::Command};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE: &str = "WakeCue";

fn current_command() -> Result<String, String> {
    let executable = env::current_exe().map_err(|error| error.to_string())?;
    Ok(format!("\"{}\" --background", executable.display()))
}

pub fn autostart_enabled() -> bool {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = root.open_subkey(RUN_KEY) else {
        return false;
    };
    let Ok(value) = key.get_value::<String, _>(RUN_VALUE) else {
        return false;
    };
    current_command().is_ok_and(|expected| value == expected)
}

pub fn set_autostart(enabled: bool) -> Result<(), String> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = root
        .create_subkey(RUN_KEY)
        .map_err(|error| error.to_string())?;
    if enabled {
        key.set_value(RUN_VALUE, &current_command()?)
            .map_err(|error| error.to_string())
    } else {
        match key.delete_value(RUN_VALUE) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

pub fn executable_directory() -> Result<PathBuf, String> {
    env::current_exe()
        .map_err(|error| error.to_string())?
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "无法确定程序目录".to_string())
}

pub fn uninstaller_path() -> Option<PathBuf> {
    executable_directory()
        .ok()
        .map(|directory| directory.join("uninstall.exe"))
        .filter(|path| path.is_file())
}

pub fn open_directory(path: PathBuf) -> Result<(), String> {
    if !path.is_dir() {
        return Err("目录不存在".to_string());
    }
    Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn launch_uninstaller() -> Result<(), String> {
    let path = uninstaller_path().ok_or_else(|| "当前为便携运行，未找到卸载程序".to_string())?;
    Command::new(path)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}
