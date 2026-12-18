use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

// --- Video Engine Module (4K60 native libmpv, loaded dynamically on demand) ---
mod mpv_dyn;
mod mpv_installer;
mod mpv_player;

// --- Conversion Engine Module (external FFmpeg, zero bytes bundled) ---
mod ffmpeg_converter;

// --- Desktop Shell Integration (Tray & Single Instance) ---
mod tray;

use ffmpeg_converter::{
    FfmpegState, ffmpeg_cancel, ffmpeg_convert_batch, ffmpeg_ensure_binary, ffmpeg_get_status,
    ffmpeg_is_available, ffmpeg_probe,
};
use mpv_installer::{MpvInstallState, mpv_cancel_download, mpv_ensure_binary};
use mpv_player::{
    MpvState, VELOX_IDLE_BG, mpv_frame_step, mpv_init, mpv_is_available, mpv_load, mpv_play_pause,
    mpv_resize, mpv_seek, mpv_set_compressor, mpv_set_loop, mpv_set_speed, mpv_set_volume,
    mpv_stop,
};

struct PendingFiles(Mutex<Vec<String>>);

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
    std::mem::take(&mut *guard)
}

pub fn run() {
    let raw_args: Vec<String> = std::env::args().collect();
    let started_in_tray = raw_args.iter().any(|a| a == "--autostart");
    let initial_files = extract_media_args(&raw_args);

    tauri::Builder::default()
        .manage(PendingFiles(Mutex::new(initial_files)))
        .manage(MpvState::new())
        .manage(MpvInstallState::new())
        .manage(FfmpegState::new())
        // On Windows, single-instance must be registered before all other plugins.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let files = extract_media_args(&argv);
            if !files.is_empty() {
                if let Some(pending) = app.try_state::<PendingFiles>()
                    && let Ok(mut guard) = pending.0.lock()
                {
                    guard.extend(files.clone());
                }
                let _ = app.emit("velox://open-files", files);
            }
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .setup(move |app| {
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
                        let _ = window.app_handle().emit("velox://reset-player", ());
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Resized(size) => {
                        if let Some(mpv) = window.app_handle().try_state::<MpvState>() {
                            mpv.resize_if_active(size.width, size.height);
                        }
                    }
                    tauri::WindowEvent::Focused(true) => {
                        if let Some(webview_win) = window.app_handle().get_webview_window("main")
                            && let Some(mpv) = window.app_handle().try_state::<MpvState>()
                        {
                            mpv.sync_window(&webview_win);
                        }
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            take_pending_files,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
