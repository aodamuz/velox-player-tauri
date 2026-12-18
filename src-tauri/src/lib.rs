use std::sync::Mutex;
#[cfg(desktop)]
use tauri::{Emitter, Manager};
use tauri::State;

#[cfg(desktop)]
mod mpv_player;
#[cfg(desktop)]
use mpv_player::*;
#[cfg(desktop)]
mod tray;
#[cfg(desktop)]
mod ffmpeg_converter;
#[cfg(desktop)]
use ffmpeg_converter::{FfmpegState, ffmpeg_cancel, ffmpeg_convert_batch, ffmpeg_is_available};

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

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_is_available() -> bool {
    false
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_init() -> Result<(), String> {
    Err("libmpv is only available on desktop".to_string())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_resize() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_load() -> Result<(), String> {
    Err("libmpv is only available on desktop".to_string())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_play_pause() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_seek() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_frame_step() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_set_volume() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_set_speed() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_set_loop() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_set_compressor() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn mpv_stop() -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn ffmpeg_is_available() -> bool {
    false
}

#[cfg(not(desktop))]
#[tauri::command]
fn ffmpeg_cancel() {}

#[cfg(not(desktop))]
#[tauri::command]
async fn ffmpeg_convert_batch() -> Result<serde_json::Value, String> {
    Err("Native FFmpeg CLI is only available on desktop".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let raw_args: Vec<String> = std::env::args().collect();
    #[cfg(desktop)]
    let started_in_tray = raw_args.iter().any(|a| a == "--autostart");
    let initial_files = extract_media_args(&raw_args);

    let mut builder = tauri::Builder::default()
        .manage(PendingFiles(Mutex::new(initial_files)))
        .plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    {
        builder = builder
            .manage(mpv_player::MpvState::new())
            .manage(FfmpegState::new())
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--autostart"]),
            ))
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
            }));
    }

    builder
        .setup(move |app| {

            #[cfg(desktop)]
            {
                tray::setup_tray(app.handle())?;
                if let Some(win) = app.get_webview_window("main") {
                    if let Err(e) = win.set_background_color(Some(mpv_player::VELOX_IDLE_BG)) {
                        eprintln!("[velox] Failed to set idle background color on startup: {e}");
                    }
                    if started_in_tray {
                        let _ = win.hide();
                    }
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        if let Some(webview_win) = window.app_handle().get_webview_window("main") {
                            if webview_win.is_fullscreen().unwrap_or(false) {
                                let _ = webview_win.set_fullscreen(false);
                            }
                            if let Some(mpv) = window.app_handle().try_state::<mpv_player::MpvState>() {
                                mpv.stop_and_clear(&webview_win);
                            } else if let Err(e) =
                                webview_win.set_background_color(Some(mpv_player::VELOX_IDLE_BG))
                            {
                                eprintln!("[velox] Failed to restore idle background color on close: {e}");
                            }
                        }
                        let _ = window.app_handle().emit("velox://reset-player", ());
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Resized(size) => {
                        if let Some(mpv) = window.app_handle().try_state::<mpv_player::MpvState>() {
                            mpv.resize_if_active(size.width, size.height);
                        }
                    }
                    tauri::WindowEvent::Focused(true) => {
                        if let Some(webview_win) = window.app_handle().get_webview_window("main")
                            && let Some(mpv) = window.app_handle().try_state::<mpv_player::MpvState>()
                        {
                            mpv.sync_window(&webview_win);
                        }
                    }
                    _ => {}
                }
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            take_pending_files,
            mpv_is_available,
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
            ffmpeg_is_available,
            ffmpeg_convert_batch,
            ffmpeg_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
