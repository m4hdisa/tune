// No console window next to the setup window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! tune Setup: the one file people download (`tune-x.y.z-setup.exe`).
//!
//! It carries tune's real installer (Tauri's NSIS setup, `payload/tune-nsis.exe`, put there by the
//! release workflow) and shows its own window instead of the NSIS wizard: Install / Update, a
//! progress bar, then "Open tune". The NSIS installer runs silently behind it.
//!
//! The same file is what installed copies download to update themselves. The updater starts it
//! with NSIS flags (`/P /UPDATE …`); with any flags, Setup opens no window and hands the command
//! line to the NSIS installer as it is. On a PC without WebView2 (which the window needs) it runs
//! the ordinary NSIS wizard, which installs WebView2 first.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, ExitCode};

const PAYLOAD: &[u8] = include_bytes!("../payload/tune-nsis.exe");
/// Set by the release workflow from the tag.
const VERSION: &str = match option_env!("TUNE_VERSION") {
    Some(v) => v,
    None => "dev",
};
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Writes the NSIS installer to a temporary folder of its own.
fn write_payload() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join(format!("tune-setup-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("tune-installer.exe");
    std::fs::write(&path, PAYLOAD).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Runs the NSIS installer with this command line, waits for it, and returns its exit code.
fn run_payload(args: &str) -> Result<i32, String> {
    let path = write_payload()?;
    let mut cmd = Command::new(&path);
    if !args.is_empty() {
        cmd.raw_arg(args);
    }
    let status = cmd.status().map_err(|e| e.to_string());
    if let Some(dir) = path.parent() {
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(status?.code().unwrap_or(1))
}

/// Where tune.exe is once installed (per-user install, or a machine-wide one from before).
fn installed_exe() -> Option<PathBuf> {
    let mut places = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        places.push(PathBuf::from(local).join("tune").join("tune.exe"));
    }
    if let Some(programs) = std::env::var_os("ProgramFiles") {
        places.push(PathBuf::from(programs).join("tune").join("tune.exe"));
    }
    places.into_iter().find(|p| p.exists())
}

/// This process's command line exactly as Windows gave it, without the program's own path,
/// so the NSIS installer sees the updater's flags unchanged.
fn raw_args() -> String {
    let line = unsafe {
        let p = windows_sys::Win32::System::Environment::GetCommandLineW();
        if p.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    };
    let line = line.trim_start();
    let rest = match line.strip_prefix('"') {
        Some(quoted) => quoted.find('"').map(|i| &quoted[i + 1..]).unwrap_or(""),
        None => line.find(char::is_whitespace).map(|i| &line[i..]).unwrap_or(""),
    };
    rest.trim().to_string()
}

/// Is the Edge WebView2 runtime installed (the setup window is drawn with it)?
fn webview2_present() -> bool {
    const ID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    [
        format!(r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{ID}"),
        format!(r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{ID}"),
        format!(r"HKCU\Software\Microsoft\EdgeUpdate\Clients\{ID}"),
    ]
    .iter()
    .any(|key| {
        Command::new("reg")
            .args(["query", key, "/v", "pv"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success() && !String::from_utf8_lossy(&o.stdout).contains("0.0.0.0"))
            .unwrap_or(false)
    })
}

#[derive(serde::Serialize)]
struct Info {
    version: &'static str,
    installed: bool,
}

#[tauri::command]
fn info() -> Info {
    Info { version: VERSION, installed: installed_exe().is_some() }
}

#[tauri::command]
async fn install() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        // a running tune keeps its files locked
        let _ = Command::new("taskkill")
            .args(["/IM", "tune.exe", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
        match run_payload("/S")? {
            0 => Ok(()),
            code => Err(format!("The installer stopped with code {code}.")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn launch(app: tauri::AppHandle) -> Result<(), String> {
    let exe = installed_exe().ok_or_else(|| "tune.exe wasn't found after installing.".to_string())?;
    Command::new(exe).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

fn main() -> ExitCode {
    let exit = |code: i32| ExitCode::from(code.clamp(0, 255) as u8);
    let args = raw_args();
    // the updater (or someone scripting the install): no window, the flags go to NSIS
    if !args.is_empty() {
        return exit(run_payload(&args).unwrap_or(1));
    }
    // no WebView2 for our window: the NSIS wizard installs it, then tune
    if !webview2_present() {
        return exit(run_payload("").unwrap_or(1));
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![info, install, launch])
        .run(tauri::generate_context!())
        .expect("error while running tune Setup");
    ExitCode::SUCCESS
}
