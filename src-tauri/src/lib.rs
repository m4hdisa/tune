mod net;

use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewWindowBuilder};

/// What Settings → Connection saved (app config folder / network.json). Read once at start.
#[derive(Default, Serialize, Deserialize)]
struct Saved {
  #[serde(default)]
  mode: net::Mode,
}

fn saved_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
  app.path().app_config_dir().ok().map(|d| d.join("network.json"))
}

fn saved_mode(app: &tauri::AppHandle) -> net::Mode {
  saved_path(app)
    .and_then(|p| std::fs::read_to_string(p).ok())
    .and_then(|s| serde_json::from_str::<Saved>(&s).ok())
    .map(|s| s.mode)
    .unwrap_or_default()
}

/// How YouTube connections are going: for the Connection row in Settings.
#[tauri::command]
async fn network_status(app: tauri::AppHandle) -> serde_json::Value {
  serde_json::json!({
    "saved": saved_mode(&app),
    "status": net::current_status(),
    "bridge": net::bridge_running().await,
  })
}

/// Saves the mode; it takes effect when the app restarts (the window's proxy is fixed at start).
#[tauri::command]
fn network_set(app: tauri::AppHandle, mode: net::Mode) -> Result<(), String> {
  let path = saved_path(&app).ok_or("no config folder")?;
  if let Some(dir) = path.parent() {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  let body = serde_json::to_string(&Saved { mode }).map_err(|e| e.to_string())?;
  std::fs::write(path, body).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_process::init())
    .invoke_handler(tauri::generate_handler![network_status, network_set])
    .setup(|app| {
      // updates from GitHub Releases (signed; public key in tauri.conf.json)
      #[cfg(desktop)]
      app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // The window is made here instead of from tauri.conf.json ("create": false there), so WebView2 can
      // be pointed at the local proxy (net.rs) on whatever port it got. Tauri's own default flags are
      // kept: passing any browser arguments replaces them.
      let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
      let mode = saved_mode(app.handle());
      if mode != net::Mode::Off {
        match net::start(mode) {
          // https only (http and the app's own pages go straight out); no QUIC, which would skip the proxy
          Ok(port) => args.push_str(&format!(" --proxy-server=https=127.0.0.1:{port} --disable-quic")),
          Err(e) => log::warn!("local proxy did not start: {e}"),
        }
      }
      let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
        .ok_or("no main window in tauri.conf.json")?;
      let builder = WebviewWindowBuilder::from_config(app.handle(), &config)?;
      #[cfg(windows)]
      let builder = builder.additional_browser_args(&args);
      #[cfg(not(windows))]
      let _ = &args;
      builder.build()?;
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
