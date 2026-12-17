use libmpv2::Mpv;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow, window::Color};

/// FM-Broadcast 0 dBFS audio stabilizer:
/// 1) `dynaudnorm` fast/smooth leveler (`f=120:g=11:p=0.99:m=100.0:r=0.40:n=1:c=1:b=1`) lifts even ultra-quiet tracks up to broadcast RMS.
/// 2) `acompressor` 4:1 soft-knee compressor with +6 dB makeup gain keeps speech/music dense and consistent.
/// 3) `alimiter` look-ahead limiter (`limit=0.99`, -0.09 dBFS) drives cleanly to 0 dB without clipping.
const MPV_0DB_FILTER: &str =
    "lavfi=[dynaudnorm=f=120:g=11:p=0.99:m=100.0:r=0.40:n=1:c=1:b=1,acompressor=threshold=-14dB:ratio=4:attack=5:release=110:knee=6dB:makeup=6dB:link=average,alimiter=level_in=1.5:limit=0.99:attack=5:release=60:asc=1:level=disabled]";
const MPV_FALLBACK_FILTER: &str =
    "lavfi=[dynaudnorm=f=120:g=11:p=0.99:m=100.0:r=0.40:n=1:c=1:b=1,alimiter=level_in=1.6:limit=0.99:attack=5:release=60:level=disabled]";

pub const VELOX_IDLE_BG: Color = Color(8, 9, 13, 255);
pub const VELOX_TRANSPARENT_BG: Color = Color(0, 0, 0, 0);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvPlaybackState {
    pub current_time: f64,
    pub duration: f64,
    pub is_playing: bool,
    pub eof_reached: bool,
}

struct NativeSurface {
    wid: i64,
    #[cfg(target_os = "windows")]
    parent_hwnd: isize,
    #[cfg(target_os = "windows")]
    backing_hwnd: isize,
    #[cfg(target_os = "linux")]
    x11_window: Option<u32>,
    #[cfg(target_os = "linux")]
    x11_conn: Option<x11rb::rust_connection::RustConnection>,
}

impl NativeSurface {
    fn create(window: &WebviewWindow, active_video: Arc<AtomicBool>) -> Result<Self, String> {
        let handle = window.window_handle().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;

        match handle.as_raw() {
            #[cfg(target_os = "windows")]
            RawWindowHandle::Win32(win32) => {
                let parent_hwnd = win32.hwnd.get() as windows_sys::Win32::Foundation::HWND;
                let backing_hwnd =
                    unsafe { create_win32_backing(parent_hwnd, Arc::clone(&active_video))? };
                Ok(Self {
                    wid: backing_hwnd as i64,
                    parent_hwnd: parent_hwnd as isize,
                    backing_hwnd: backing_hwnd as isize,
                })
            }
            #[cfg(target_os = "linux")]
            RawWindowHandle::Xlib(xlib) => {
                let _ = active_video;
                let (child_win, conn) =
                    create_x11_child(xlib.window as u32, size.width as u16, size.height as u16)?;
                Ok(Self {
                    wid: child_win as i64,
                    x11_window: Some(child_win),
                    x11_conn: Some(conn),
                })
            }
            _ => Err("Unsupported native window handle for libmpv embedding".to_string()),
        }
    }

    fn set_visible(&self, visible: bool, width: u32, height: u32) {
        #[cfg(target_os = "windows")]
        unsafe {
            let _ = (width, height);
            sync_win32_backing(
                self.parent_hwnd as windows_sys::Win32::Foundation::HWND,
                self.backing_hwnd as windows_sys::Win32::Foundation::HWND,
                visible,
            );
        }

        #[cfg(target_os = "linux")]
        if let (Some(conn), Some(win)) = (self.x11_conn.as_ref(), self.x11_window) {
            set_x11_child_visible(conn, win, visible, width as u16, height as u16);
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        let _ = (visible, width, height);
    }

    fn resize(&self, width: u32, height: u32, visible: bool) {
        if width == 0 || height == 0 {
            return;
        }

        #[cfg(target_os = "windows")]
        unsafe {
            sync_win32_backing(
                self.parent_hwnd as windows_sys::Win32::Foundation::HWND,
                self.backing_hwnd as windows_sys::Win32::Foundation::HWND,
                visible,
            );
        }

        #[cfg(target_os = "linux")]
        if let (Some(conn), Some(win)) = (self.x11_conn.as_ref(), self.x11_window) {
            resize_x11_child(conn, win, width as u16, height as u16);
            if !visible {
                set_x11_child_visible(conn, win, false, width as u16, height as u16);
            }
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        let _ = (width, height, visible);
    }
}

pub fn force_redraw_window(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    if let Ok(handle) = window.window_handle()
        && let RawWindowHandle::Win32(win32) = handle.as_raw()
    {
        unsafe {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::Graphics::Gdi::{RDW_INVALIDATE, RDW_UPDATENOW, RedrawWindow};
            RedrawWindow(
                win32.hwnd.get() as HWND,
                std::ptr::null(),
                std::ptr::null_mut(),
                RDW_INVALIDATE | RDW_UPDATENOW,
            );
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

#[cfg(target_os = "windows")]
const VELOX_BACKING_SUBCLASS_ID: usize = 0x5645_4C58;

#[cfg(target_os = "windows")]
struct Win32BackingSync {
    backing_hwnd: isize,
    active_video: Arc<AtomicBool>,
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn win32_backing_wndproc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    msg: u32,
    w_param: windows_sys::Win32::Foundation::WPARAM,
    l_param: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, MA_NOACTIVATE, WM_CLOSE, WM_MOUSEACTIVATE,
    };

    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as isize,
        WM_CLOSE => 0,
        _ => unsafe { DefWindowProcW(hwnd, msg, w_param, l_param) },
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn win32_parent_subclass_proc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    u_msg: u32,
    w_param: windows_sys::Win32::Foundation::WPARAM,
    l_param: windows_sys::Win32::Foundation::LPARAM,
    u_id_subclass: usize,
    dw_ref_data: usize,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DestroyWindow, SIZE_MINIMIZED, SW_HIDE, ShowWindow, WM_ACTIVATE, WM_MOVE, WM_NCDESTROY,
        WM_SHOWWINDOW, WM_SIZE, WM_WINDOWPOSCHANGED,
    };

    let data_ptr = dw_ref_data as *mut Win32BackingSync;
    if !data_ptr.is_null() {
        let data = unsafe { &*data_ptr };
        let backing_hwnd = data.backing_hwnd as HWND;
        match u_msg {
            WM_SHOWWINDOW if w_param == 0 => unsafe {
                ShowWindow(backing_hwnd, SW_HIDE);
            },
            WM_SIZE if w_param == SIZE_MINIMIZED as usize => unsafe {
                ShowWindow(backing_hwnd, SW_HIDE);
            },
            WM_WINDOWPOSCHANGED | WM_MOVE | WM_SIZE | WM_SHOWWINDOW | WM_ACTIVATE => unsafe {
                sync_win32_backing(
                    hwnd,
                    backing_hwnd,
                    data.active_video.load(Ordering::Relaxed),
                );
            },
            WM_NCDESTROY => unsafe {
                RemoveWindowSubclass(hwnd, Some(win32_parent_subclass_proc), u_id_subclass);
                let boxed = Box::from_raw(data_ptr);
                DestroyWindow(boxed.backing_hwnd as HWND);
            },
            _ => {}
        }
    }

    unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) }
}

#[cfg(target_os = "windows")]
unsafe fn sync_win32_backing(
    parent_hwnd: windows_sys::Win32::Foundation::HWND,
    backing_hwnd: windows_sys::Win32::Foundation::HWND,
    active_video: bool,
) {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND, DwmSetWindowAttribute,
    };
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, IsIconic, IsWindowVisible, IsZoomed, SW_HIDE, SWP_NOACTIVATE,
        SWP_SHOWWINDOW, SetWindowPos, ShowWindow,
    };

    unsafe {
        if !active_video || IsWindowVisible(parent_hwnd) == 0 || IsIconic(parent_hwnd) != 0 {
            ShowWindow(backing_hwnd, SW_HIDE);
            return;
        }

        let mut rc = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetClientRect(parent_hwnd, &mut rc) == 0 {
            return;
        }

        let width = rc.right - rc.left;
        let height = rc.bottom - rc.top;
        if width <= 0 || height <= 0 {
            ShowWindow(backing_hwnd, SW_HIDE);
            return;
        }

        let mut pt = POINT {
            x: rc.left,
            y: rc.top,
        };
        if ClientToScreen(parent_hwnd, &mut pt) == 0 {
            return;
        }

        let corner_pref = if IsZoomed(parent_hwnd) != 0 {
            DWMWCP_DONOTROUND
        } else {
            DWMWCP_ROUND
        };
        let _ = DwmSetWindowAttribute(
            backing_hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as _,
            &corner_pref as *const _ as *const _,
            std::mem::size_of_val(&corner_pref) as u32,
        );

        // Place the unowned WS_POPUP video window directly behind the transparent WebView2 host
        SetWindowPos(
            backing_hwnd,
            parent_hwnd,
            pt.x,
            pt.y,
            width,
            height,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

#[cfg(target_os = "windows")]
unsafe fn create_win32_backing(
    parent: windows_sys::Win32::Foundation::HWND,
    active_video: Arc<AtomicBool>,
) -> Result<windows_sys::Win32::Foundation::HWND, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{BOOL, TRUE};
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DwmSetWindowAttribute};
    use windows_sys::Win32::Graphics::Gdi::{BLACK_BRUSH, GetStockObject};
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CS_HREDRAW, CS_VREDRAW, CreateWindowExW, RegisterClassW, WNDCLASSW, WS_CLIPCHILDREN,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    let class_name: Vec<u16> = "VeloxMpvSurface\0".encode_utf16().collect();
    unsafe {
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(win32_backing_wndproc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: null_mut(),
            hIcon: null_mut(),
            hCursor: null_mut(),
            hbrBackground: GetStockObject(BLACK_BRUSH),
            lpszMenuName: null(),
            lpszClassName: class_name.as_ptr(),
        };
        RegisterClassW(&wc);

        // Create an unowned WS_POPUP backing window so DWM composites the transparent WebView2
        // window directly above libmpv instead of clipping a WS_CHILD sibling behind WebView2.
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class_name.as_ptr(),
            null(),
            WS_POPUP | WS_CLIPCHILDREN,
            0,
            0,
            1,
            1,
            null_mut(),
            null_mut(),
            null_mut(),
            null(),
        );

        if hwnd.is_null() {
            return Err("Failed to create Win32 backing HWND for libmpv".to_string());
        }

        let disable_transitions: BOOL = TRUE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED as _,
            &disable_transitions as *const _ as *const _,
            std::mem::size_of::<BOOL>() as u32,
        );

        let sync_data = Box::new(Win32BackingSync {
            backing_hwnd: hwnd as isize,
            active_video,
        });
        let sync_ptr = Box::into_raw(sync_data);
        if SetWindowSubclass(
            parent,
            Some(win32_parent_subclass_proc),
            VELOX_BACKING_SUBCLASS_ID,
            sync_ptr as usize,
        ) == 0
        {
            drop(Box::from_raw(sync_ptr));
            windows_sys::Win32::UI::WindowsAndMessaging::DestroyWindow(hwnd);
            return Err("Failed to subclass parent HWND for libmpv backing sync".to_string());
        }

        Ok(hwnd)
    }
}

#[cfg(target_os = "linux")]
fn create_x11_child(
    parent: u32,
    width: u16,
    height: u16,
) -> Result<(u32, x11rb::rust_connection::RustConnection), String> {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{
        ConfigureWindowAux, ConnectionExt, CreateWindowAux, StackMode, WindowClass,
    };

    let (conn, screen_num) = x11rb::connect(None).map_err(|e| e.to_string())?;
    let screen = &conn.setup().roots[screen_num];
    let win = conn.generate_id().map_err(|e| e.to_string())?;

    conn.create_window(
        x11rb::COPY_FROM_PARENT as u8,
        win,
        parent,
        0,
        0,
        width.max(1),
        height.max(1),
        0,
        WindowClass::INPUT_OUTPUT,
        0,
        &CreateWindowAux::new().background_pixel(screen.black_pixel),
    )
    .map_err(|e| e.to_string())?;

    conn.configure_window(
        win,
        &ConfigureWindowAux::new().stack_mode(StackMode::BELOW),
    )
    .map_err(|e| e.to_string())?;
    conn.flush().map_err(|e| e.to_string())?;
    Ok((win, conn))
}

#[cfg(target_os = "linux")]
fn set_x11_child_visible(
    conn: &x11rb::rust_connection::RustConnection,
    win: u32,
    visible: bool,
    width: u16,
    height: u16,
) {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConfigureWindowAux, ConnectionExt, StackMode};

    if visible {
        let _ = conn.configure_window(
            win,
            &ConfigureWindowAux::new()
                .width(width.max(1) as u32)
                .height(height.max(1) as u32)
                .stack_mode(StackMode::BELOW),
        );
        let _ = conn.map_window(win);
    } else {
        let _ = conn.unmap_window(win);
    }
    let _ = conn.flush();
}

#[cfg(target_os = "linux")]
fn resize_x11_child(
    conn: &x11rb::rust_connection::RustConnection,
    win: u32,
    width: u16,
    height: u16,
) {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConfigureWindowAux, ConnectionExt, StackMode};

    let _ = conn.configure_window(
        win,
        &ConfigureWindowAux::new()
            .width(width.max(1) as u32)
            .height(height.max(1) as u32)
            .stack_mode(StackMode::BELOW),
    );
    let _ = conn.flush();
}

pub struct MpvController {
    mpv: Arc<Mutex<Mpv>>,
    surface: NativeSurface,
    stop_flag: Arc<AtomicBool>,
    active_media: Arc<AtomicBool>,
    active_video: Arc<AtomicBool>,
}

pub struct MpvState {
    controller: Mutex<Option<MpvController>>,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            controller: Mutex::new(None),
        }
    }

    pub fn stop_and_clear(&self, window: &WebviewWindow) {
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            ctrl.active_media.store(false, Ordering::Relaxed);
            ctrl.active_video.store(false, Ordering::Relaxed);
            if let Ok(mpv) = ctrl.mpv.lock() {
                let _ = mpv.command("stop", &[]);
                let _ = mpv.set_property("pause", true);
            }
            ctrl.surface.set_visible(false, 0, 0);
        }
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        force_redraw_window(window);
    }

    pub fn sync_window(&self, window: &WebviewWindow) {
        let has_video = if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let active_video = ctrl.active_video.load(Ordering::Relaxed);
            if active_video {
                let size = window
                    .inner_size()
                    .unwrap_or(tauri::PhysicalSize::new(1280, 720));
                let _ = window.set_background_color(Some(VELOX_TRANSPARENT_BG));
                ctrl.surface.set_visible(true, size.width, size.height);
            } else {
                ctrl.surface.set_visible(false, 0, 0);
                let _ = window.set_background_color(Some(VELOX_IDLE_BG));
            }
            active_video
        } else {
            let _ = window.set_background_color(Some(VELOX_IDLE_BG));
            false
        };

        if !has_video {
            let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        }
        force_redraw_window(window);
    }
}

impl Drop for MpvController {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn mpv_is_available() -> bool {
    true
}

#[tauri::command]
pub fn mpv_init(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    let mut guard = state.controller.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(());
    }

    let _ = window.set_background_color(Some(VELOX_IDLE_BG));
    let active_video = Arc::new(AtomicBool::new(false));
    let surface = NativeSurface::create(&window, Arc::clone(&active_video))?;
    let wid = surface.wid;

    let mpv = Mpv::with_initializer(|init| {
        init.set_option("wid", wid)?;
        init.set_option("vo", "gpu")?;
        init.set_option("hwdec", "auto-safe")?;
        init.set_option("keep-open", "yes")?;
        init.set_option("osc", "no")?;
        init.set_option("osd-level", "0")?;
        init.set_option("input-default-bindings", "no")?;
        init.set_option("input-vo-keyboard", "no")?;
        init.set_option("audio-display", "no")?;
        Ok(())
    })
    .map_err(|e| format!("Failed to initialize libmpv: {e}"))?;

    let mpv_arc = Arc::new(Mutex::new(mpv));
    let stop_flag = Arc::new(AtomicBool::new(false));
    let active_media = Arc::new(AtomicBool::new(false));

    let poller_mpv = Arc::clone(&mpv_arc);
    let poller_stop = Arc::clone(&stop_flag);
    let poller_active = Arc::clone(&active_media);
    std::thread::spawn(move || {
        let mut last_eof = false;
        let mut last_time = f64::NAN;
        let mut last_duration = f64::NAN;
        let mut last_playing: Option<bool> = None;

        while !poller_stop.load(Ordering::Relaxed) {
            if !poller_active.load(Ordering::Relaxed) {
                last_eof = false;
                last_time = f64::NAN;
                last_duration = f64::NAN;
                last_playing = None;
                std::thread::sleep(Duration::from_millis(220));
                continue;
            }

            let mut is_playing = false;
            let mut state_to_emit: Option<MpvPlaybackState> = None;
            if let Ok(mpv) = poller_mpv.lock() {
                let current_time = mpv.get_property::<f64>("time-pos").unwrap_or(0.0);
                let duration = mpv.get_property::<f64>("duration").unwrap_or(0.0);
                let paused = mpv.get_property::<bool>("pause").unwrap_or(true);
                let eof = mpv.get_property::<bool>("eof-reached").unwrap_or(false);

                let eof_edge = eof && !last_eof;
                last_eof = eof;
                is_playing = !paused && !eof;

                let changed = eof_edge
                    || last_playing != Some(is_playing)
                    || !last_time.is_finite()
                    || (current_time - last_time).abs() >= 0.04
                    || !last_duration.is_finite()
                    || (duration - last_duration).abs() >= 0.01;

                if changed {
                    last_time = current_time;
                    last_duration = duration;
                    last_playing = Some(is_playing);
                    state_to_emit = Some(MpvPlaybackState {
                        current_time,
                        duration,
                        is_playing,
                        eof_reached: eof_edge,
                    });
                }
            }
            if let Some(state) = state_to_emit {
                let _ = app.emit("mpv://state", state);
            }
            let sleep_ms = if is_playing { 80 } else { 220 };
            std::thread::sleep(Duration::from_millis(sleep_ms));
        }
    });

    *guard = Some(MpvController {
        mpv: mpv_arc,
        surface,
        stop_flag,
        active_media,
        active_video,
    });
    Ok(())
}

#[tauri::command]
pub fn mpv_resize(width: u32, height: u32, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    if let Some(ctrl) = guard.as_ref() {
        let visible = ctrl.active_video.load(Ordering::Relaxed);
        ctrl.surface.resize(width, height, visible);
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_load(
    path: String,
    is_video: Option<bool>,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;

    let video_mode = is_video.unwrap_or(true);
    ctrl.active_media.store(true, Ordering::Relaxed);
    ctrl.active_video.store(video_mode, Ordering::Relaxed);

    if video_mode {
        let _ = window.set_background_color(Some(VELOX_TRANSPARENT_BG));
        let size = window
            .inner_size()
            .unwrap_or(tauri::PhysicalSize::new(1280, 720));
        ctrl.surface.set_visible(true, size.width, size.height);
    } else {
        ctrl.surface.set_visible(false, 0, 0);
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
    }
    force_redraw_window(&window);

    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.command("loadfile", &[&path, "replace"])
        .map_err(|e| e.to_string())?;
    mpv.set_property("pause", false).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn mpv_play_pause(play: Option<bool>, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    match play {
        Some(p) => mpv.set_property("pause", !p).map_err(|e| e.to_string()),
        None => mpv.command("cycle", &["pause"]).map_err(|e| e.to_string()),
    }
}

#[tauri::command]
pub fn mpv_seek(seconds: f64, relative: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let mode = if relative { "relative" } else { "absolute" };
    let sec_str = format!("{seconds:.3}");
    mpv.command("seek", &[&sec_str, mode])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_frame_step(forward: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let cmd = if forward {
        "frame-step"
    } else {
        "frame-back-step"
    };
    mpv.command(cmd, &[]).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64, muted: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round();
    mpv.set_property("volume", vol_pct)
        .map_err(|e| e.to_string())?;
    mpv.set_property("mute", muted).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_speed(speed: f64, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.set_property("speed", speed.clamp(0.25, 4.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_loop(looping: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let val = if looping { "inf" } else { "no" };
    mpv.set_property("loop-file", val)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_compressor(enabled: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    if !enabled {
        return mpv.set_property("af", "").map_err(|e| e.to_string());
    }
    if mpv.set_property("af", MPV_0DB_FILTER).is_ok() {
        return Ok(());
    }
    if mpv.set_property("af", MPV_FALLBACK_FILTER).is_ok() {
        return Ok(());
    }
    let _ = mpv.set_property("af", "");
    Err("Failed to initialize libmpv audio stabilizer filter".to_string())
}

#[tauri::command]
pub fn mpv_stop(window: WebviewWindow, state: State<'_, MpvState>) -> Result<(), String> {
    state.stop_and_clear(&window);
    Ok(())
}
