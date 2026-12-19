use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

// --- Video Engine Module (4K60 native libmpv, loaded dynamically on demand) ---
mod mpv_dyn;
mod mpv_installer;
mod mpv_player;

// --- Conversion Engine Module (external FFmpeg, zero bytes bundled) ---
mod ffmpeg_converter;

// --- Power Management Module (Windows SetThreadExecutionState) ---
mod keep_awake;

// --- Desktop Shell Integration (Tray & Single Instance) ---
mod tray;

use ffmpeg_converter::{
    FfmpegState, ffmpeg_cancel, ffmpeg_convert_batch, ffmpeg_ensure_binary, ffmpeg_get_status,
    ffmpeg_is_available, ffmpeg_probe,
};
use keep_awake::{KeepAwakeState, set_keep_awake};
use mpv_installer::{MpvInstallState, mpv_cancel_download, mpv_ensure_binary};
use mpv_player::{
    MpvState, VELOX_IDLE_BG, mpv_frame_step, mpv_init, mpv_is_available, mpv_load, mpv_play_pause,
    mpv_resize, mpv_seek, mpv_set_compressor, mpv_set_loop, mpv_set_speed, mpv_set_volume,
    mpv_stop,
};

struct PendingFilesInner {
    files: Vec<String>,
    frontend_ready: bool,
}

struct PendingFiles(Mutex<PendingFilesInner>);

fn extract_media_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-') && !arg.trim().is_empty())
        .cloned()
        .collect()
}

#[tauri::command]
fn take_pending_files(state: State<'_, PendingFiles>) -> Vec<String> {
    let mut guard = state.0.lock().unwrap_or_else(|e| e.into_inner());
    guard.frontend_ready = true;
    std::mem::take(&mut guard.files)
}

#[tauri::command]
fn check_media_path_exists(path: String) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.contains("://") {
        return true;
    }
    std::path::Path::new(trimmed).is_file()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdaterConfigStatus {
    configured: bool,
    current_version: String,
}

#[tauri::command]
fn get_updater_config_status(app: tauri::AppHandle) -> UpdaterConfigStatus {
    let current_version = app.package_info().version.to_string();
    let configured = serde_json::to_value(&app.config().plugins)
        .ok()
        .and_then(|plugins| {
            plugins
                .get("updater")
                .and_then(|u| u.get("pubkey"))
                .and_then(|v| v.as_str())
                .map(|k| !k.trim().is_empty())
        })
        .unwrap_or(false);
    UpdaterConfigStatus {
        configured,
        current_version,
    }
}

pub fn run() {
    let raw_args: Vec<String> = std::env::args().collect();
    let started_in_tray = raw_args.iter().any(|a| a == "--autostart");
    let initial_files = extract_media_args(&raw_args);

    tauri::Builder::default()
        .manage(PendingFiles(Mutex::new(PendingFilesInner {
            files: initial_files,
            frontend_ready: false,
        })))
        .manage(MpvState::new())
        .manage(MpvInstallState::new())
        .manage(FfmpegState::new())
        .manage(KeepAwakeState::new())
        // On Windows, single-instance must be registered before all other plugins.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let files = extract_media_args(&argv);
            if !files.is_empty() {
                if let Some(pending) = app.try_state::<PendingFiles>()
                    && let Ok(mut guard) = pending.0.lock()
                    && !guard.frontend_ready
                {
                    guard.files.extend(files.clone());
                }
                let _ = app.emit("velox://open-files", files);
            }
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(move |app| {
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_updater::Builder::new().build())?;
            tray::setup_tray(app.handle())?;
            if let Some(win) = app.get_webview_window("main") {
                if let Err(e) = win.set_background_color(Some(VELOX_IDLE_BG)) {
                    eprintln!("[velox] Failed to set idle background color on startup: {e}");
                }
                if started_in_tray {
                    let _ = win.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.app_handle().emit("velox://window-active", false);
                        if let Some(webview_win) = window.app_handle().get_webview_window("main") {
                            if webview_win.is_fullscreen().unwrap_or(false) {
                                let _ = webview_win.set_fullscreen(false);
                            }
                            if let Some(mpv) = window.app_handle().try_state::<MpvState>() {
                                mpv.stop_and_clear(&webview_win);
                            } else if let Err(e) =
                                webview_win.set_background_color(Some(VELOX_IDLE_BG))
                            {
                                eprintln!(
                                    "[velox] Failed to restore idle background color on close: {e}"
                                );
                            }
                        }
                        if let Some(keep_awake) = window.app_handle().try_state::<KeepAwakeState>() {
                            keep_awake.set_enabled(false);
                        }
                        let _ = window.app_handle().emit("velox://reset-player", ());
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Resized(size) => {
                        if let Some(mpv) = window.app_handle().try_state::<MpvState>() {
                            mpv.resize_if_active(size.width, size.height);
                        }
                    }
                    tauri::WindowEvent::Focused(true) => {
                        let is_minimized = window.is_minimized().unwrap_or(false);
                        let is_visible = window.is_visible().unwrap_or(true);
                        if !is_minimized && is_visible {
                            if let Some(webview_win) =
                                window.app_handle().get_webview_window("main")
                                && let Some(mpv) = window.app_handle().try_state::<MpvState>()
                            {
                                mpv.sync_window(&webview_win);
                            }
                            let _ = window.app_handle().emit("velox://window-active", true);
                        }
                    }
                    tauri::WindowEvent::Focused(false) => {
                        let _ = window.app_handle().emit("velox://window-active", false);
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            take_pending_files,
            check_media_path_exists,
            get_updater_config_status,
            // Video engine (native libmpv 4K60)
            mpv_is_available,
            mpv_ensure_binary,
            mpv_cancel_download,
            mpv_init,
            mpv_resize,
            mpv_load,
            mpv_play_pause,
            mpv_seek,
            mpv_frame_step,
            mpv_set_volume,
            mpv_set_speed,
            mpv_set_loop,
            mpv_set_compressor,
            mpv_stop,
            // Conversion engine (external FFmpeg)
            ffmpeg_is_available,
            ffmpeg_get_status,
            ffmpeg_ensure_binary,
            ffmpeg_probe,
            ffmpeg_convert_batch,
            ffmpeg_cancel,
            // Power management (keep system & display awake)
            set_keep_awake,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
