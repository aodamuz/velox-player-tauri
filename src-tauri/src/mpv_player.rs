use libmpv2::Mpv;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::sync::{
    Arc, Condvar, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow, window::Color};

/// Transparent Volume Leveler (zero-saturation loudness normalizer + peak safety guard):
/// 1) `dynaudnorm` (`f=350:g=15:p=0.89:m=12.0:r=0.18:n=1:c=1:b=1`) smoothly balances quiet and loud tracks to -15 dBFS RMS while capping peaks below -1.0 dBFS.
/// 2) `alimiter` (`level_in=1.0:limit=0.94`) acts purely as a unity-gain safety peak guard (-0.5 dBFS) without overdrive or saturation.
const MPV_0DB_FILTER: &str =
    "lavfi=[dynaudnorm=f=350:g=15:p=0.89:m=12.0:r=0.18:n=1:c=1:b=1,alimiter=level_in=1.0:limit=0.94:attack=5:release=60:asc=1:level=disabled]";
const MPV_FALLBACK_FILTER: &str =
    "lavfi=[dynaudnorm=f=350:g=15:p=0.89:m=12.0:r=0.18:n=1:c=1:b=1]";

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvErrorPayload {
    pub message: String,
    pub source: String,
}

#[derive(Default)]
struct PollerSignal {
    active_media: bool,
    playing: bool,
    force_poll: bool,
    stop: bool,
}

struct PollerWake {
    state: Mutex<PollerSignal>,
    cvar: Condvar,
}

impl PollerWake {
    fn new() -> Self {
        Self {
            state: Mutex::new(PollerSignal::default()),
            cvar: Condvar::new(),
        }
    }

    fn update<F: FnOnce(&mut PollerSignal)>(&self, f: F) {
        if let Ok(mut guard) = self.state.lock() {
            f(&mut guard);
            self.cvar.notify_all();
        }
    }

    fn request_poll(&self, playing_hint: Option<bool>) {
        self.update(|s| {
            s.force_poll = true;
            if let Some(p) = playing_hint {
                s.playing = p;
            }
        });
    }

    fn request_stop(&self) {
        self.update(|s| {
            s.active_media = false;
            s.playing = false;
            s.force_poll = false;
            s.stop = true;
        });
    }
}

#[cfg(target_os = "windows")]
#[derive(Clone, Copy, PartialEq, Eq)]
struct Win32BackingGeometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    visible: bool,
    zoomed: bool,
}

struct NativeSurface {
    wid: i64,
    #[cfg(target_os = "windows")]
    parent_hwnd: isize,
    #[cfg(target_os = "windows")]
    backing_hwnd: isize,
    #[cfg(target_os = "windows")]
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
    #[cfg(target_os = "linux")]
    x11_window: Option<u32>,
    #[cfg(target_os = "linux")]
    x11_conn: Option<x11rb::rust_connection::RustConnection>,
}

enum DetachedSurface {
    #[cfg(target_os = "windows")]
    Win32 { backing_hwnd: isize },
    #[cfg(target_os = "linux")]
    X11 {
        window: u32,
        conn: x11rb::rust_connection::RustConnection,
    },
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    None,
}

impl NativeSurface {
    fn create(window: &WebviewWindow, active_video: Arc<AtomicBool>) -> Result<Self, String> {
        let handle = window.window_handle().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;

        match handle.as_raw() {
            #[cfg(target_os = "windows")]
            RawWindowHandle::Win32(win32) => {
                let parent_hwnd = win32.hwnd.get() as windows_sys::Win32::Foundation::HWND;
                let last_state = Arc::new(Mutex::new(None));
                let backing_hwnd = unsafe {
                    create_win32_backing(
                        parent_hwnd,
                        Arc::clone(&active_video),
                        Arc::clone(&last_state),
                    )?
                };
                Ok(Self {
                    wid: backing_hwnd as isize as i64,
                    parent_hwnd: parent_hwnd as isize,
                    backing_hwnd: backing_hwnd as isize,
                    last_state,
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
            _ => {
                let _ = (active_video, size);
                Err("Unsupported native window handle for libmpv embedding".to_string())
            }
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
                &self.last_state,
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
                &self.last_state,
                false,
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

    /// Hide surface and detach parent subclass immediately on the main thread.
    /// The underlying backing window stays alive until libmpv finishes shutting down,
    /// avoiding rendering into a destroyed native handle.
    fn begin_detach(self) -> DetachedSurface {
        #[cfg(target_os = "windows")]
        unsafe {
            detach_win32_subclass_and_hide(
                self.parent_hwnd as windows_sys::Win32::Foundation::HWND,
                self.backing_hwnd as windows_sys::Win32::Foundation::HWND,
                &self.last_state,
            );
            DetachedSurface::Win32 {
                backing_hwnd: self.backing_hwnd,
            }
        }

        #[cfg(target_os = "linux")]
        {
            if let (Some(conn), Some(win)) = (self.x11_conn, self.x11_window) {
                set_x11_child_visible(&conn, win, false, 0, 0);
                return DetachedSurface::X11 { window: win, conn };
            }
            panic!("X11 surface missing handle during detach");
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        {
            let _ = self.wid;
            DetachedSurface::None
        }
    }
}

impl DetachedSurface {
    fn destroy_after_mpv_exit(self, window: &WebviewWindow) {
        match self {
            #[cfg(target_os = "windows")]
            DetachedSurface::Win32 { backing_hwnd } => {
                // DestroyWindow must execute on the thread that created the HWND.
                let _ = window.run_on_main_thread(move || unsafe {
                    use windows_sys::Win32::Foundation::HWND;
                    use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyWindow, IsWindow};
                    let hwnd = backing_hwnd as HWND;
                    if IsWindow(hwnd) != 0 {
                        DestroyWindow(hwnd);
                    }
                });
            }
            #[cfg(target_os = "linux")]
            DetachedSurface::X11 { window: win, conn } => {
                let _ = window;
                use x11rb::connection::Connection;
                use x11rb::protocol::xproto::ConnectionExt;
                let _ = conn.destroy_window(win);
                let _ = conn.flush();
            }
            #[cfg(not(any(target_os = "windows", target_os = "linux")))]
            DetachedSurface::None => {
                let _ = window;
            }
        }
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
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
}

#[cfg(target_os = "windows")]
unsafe fn hide_win32_backing(
    backing_hwnd: windows_sys::Win32::Foundation::HWND,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindow, SW_HIDE, ShowWindow};

    let should_hide = if let Ok(mut guard) = last_state.try_lock() {
        let was_visible = guard.map(|g| g.visible).unwrap_or(true);
        if let Some(prev) = guard.as_mut() {
            prev.visible = false;
        }
        was_visible
    } else {
        true
    };

    if should_hide && unsafe { IsWindow(backing_hwnd) } != 0 {
        unsafe {
            ShowWindow(backing_hwnd, SW_HIDE);
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn win32_backing_wndproc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    msg: u32,
    w_param: windows_sys::Win32::Foundation::WPARAM,
    l_param: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, MA_NOACTIVATE, WM_CLOSE, WM_ERASEBKGND, WM_MOUSEACTIVATE,
    };

    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as isize,
        // Skip GDI background erase so active libmpv GPU swapchain frames do not flash.
        WM_ERASEBKGND => 1,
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
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DestroyWindow, IsWindow, SIZE_MINIMIZED, SWP_NOZORDER, WINDOWPOS, WM_ACTIVATE, WM_MOVE,
        WM_NCDESTROY, WM_SHOWWINDOW, WM_SIZE, WM_WINDOWPOSCHANGED,
    };

    let data_ptr = dw_ref_data as *mut Win32BackingSync;
    if !data_ptr.is_null() {
        let data = unsafe { &*data_ptr };
        let backing_hwnd = data.backing_hwnd as HWND;
        match u_msg {
            WM_SHOWWINDOW => {
                if w_param == 0 {
                    unsafe {
                        hide_win32_backing(backing_hwnd, &data.last_state);
                    }
                } else {
                    unsafe {
                        sync_win32_backing(
                            hwnd,
                            backing_hwnd,
                            data.active_video.load(Ordering::Acquire),
                            &data.last_state,
                            true,
                        );
                    }
                }
            }
            WM_SIZE if w_param == SIZE_MINIMIZED as usize => unsafe {
                hide_win32_backing(backing_hwnd, &data.last_state);
            },
            WM_ACTIVATE => {
                let activated = (w_param & 0xFFFF) != 0;
                unsafe {
                    sync_win32_backing(
                        hwnd,
                        backing_hwnd,
                        data.active_video.load(Ordering::Acquire),
                        &data.last_state,
                        activated,
                    );
                }
            }
            WM_WINDOWPOSCHANGED => {
                let force_zorder = if l_param != 0 {
                    let wp = unsafe { &*(l_param as *const WINDOWPOS) };
                    (wp.flags & SWP_NOZORDER) == 0
                } else {
                    false
                };
                unsafe {
                    sync_win32_backing(
                        hwnd,
                        backing_hwnd,
                        data.active_video.load(Ordering::Acquire),
                        &data.last_state,
                        force_zorder,
                    );
                }
            }
            WM_MOVE | WM_SIZE => unsafe {
                sync_win32_backing(
                    hwnd,
                    backing_hwnd,
                    data.active_video.load(Ordering::Acquire),
                    &data.last_state,
                    false,
                );
            },
            WM_NCDESTROY => unsafe {
                let mut ref_data: usize = 0;
                let has = GetWindowSubclass(
                    hwnd,
                    Some(win32_parent_subclass_proc),
                    u_id_subclass,
                    &mut ref_data,
                );
                RemoveWindowSubclass(hwnd, Some(win32_parent_subclass_proc), u_id_subclass);
                if has != 0 && ref_data != 0 {
                    let boxed = Box::from_raw(ref_data as *mut Win32BackingSync);
                    let bh = boxed.backing_hwnd as HWND;
                    if IsWindow(bh) != 0 {
                        DestroyWindow(bh);
                    }
                }
            },
            _ => {}
        }
    }

    unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) }
}

#[cfg(target_os = "windows")]
unsafe fn detach_win32_subclass_and_hide(
    parent_hwnd: windows_sys::Win32::Foundation::HWND,
    backing_hwnd: windows_sys::Win32::Foundation::HWND,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
) {
    use windows_sys::Win32::UI::Shell::{GetWindowSubclass, RemoveWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::IsWindow;

    unsafe {
        hide_win32_backing(backing_hwnd, last_state);
        if let Ok(mut guard) = last_state.try_lock() {
            *guard = None;
        }
        if IsWindow(parent_hwnd) != 0 {
            let mut ref_data: usize = 0;
            let has = GetWindowSubclass(
                parent_hwnd,
                Some(win32_parent_subclass_proc),
                VELOX_BACKING_SUBCLASS_ID,
                &mut ref_data,
            );
            RemoveWindowSubclass(
                parent_hwnd,
                Some(win32_parent_subclass_proc),
                VELOX_BACKING_SUBCLASS_ID,
            );
            if has != 0 && ref_data != 0 {
                drop(Box::from_raw(ref_data as *mut Win32BackingSync));
            }
        }
    }
}

#[cfg(target_os = "windows")]
unsafe fn sync_win32_backing(
    parent_hwnd: windows_sys::Win32::Foundation::HWND,
    backing_hwnd: windows_sys::Win32::Foundation::HWND,
    active_video: bool,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
    force_zorder: bool,
) {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND, DwmSetWindowAttribute,
    };
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, IsIconic, IsWindow, IsWindowVisible, IsZoomed, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW, SetWindowPos,
    };

    unsafe {
        if IsWindow(backing_hwnd) == 0 {
            return;
        }
        if !active_video || IsWindowVisible(parent_hwnd) == 0 || IsIconic(parent_hwnd) != 0 {
            hide_win32_backing(backing_hwnd, last_state);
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
            hide_win32_backing(backing_hwnd, last_state);
            return;
        }

        let mut pt = POINT {
            x: rc.left,
            y: rc.top,
        };
        if ClientToScreen(parent_hwnd, &mut pt) == 0 {
            return;
        }

        let zoomed = IsZoomed(parent_hwnd) != 0;
        let next = Win32BackingGeometry {
            x: pt.x,
            y: pt.y,
            width,
            height,
            visible: true,
            zoomed,
        };

        // Compare and update cached state before issuing Win32 calls so WndProc
        // never re-enters a held lock and avoids redundant DWM/SetWindowPos churn.
        let (need_corner, need_pos, need_show, pos_changed, size_changed) = {
            let Ok(mut guard) = last_state.try_lock() else {
                return;
            };
            let prev = *guard;
            let corner_changed = prev.map(|p| p.zoomed != zoomed).unwrap_or(true);
            let show_needed = prev.map(|p| !p.visible).unwrap_or(true);
            let moved = prev.map(|p| p.x != pt.x || p.y != pt.y).unwrap_or(true);
            let resized = prev
                .map(|p| p.width != width || p.height != height)
                .unwrap_or(true);
            let pos_needed = show_needed || moved || resized || force_zorder;
            if corner_changed || pos_needed {
                *guard = Some(next);
            }
            (corner_changed, pos_needed, show_needed, moved, resized)
        };

        if need_corner {
            let corner_pref = if zoomed {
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
        }

        if need_pos {
            let mut flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            if need_show {
                flags |= SWP_SHOWWINDOW;
            } else {
                if !pos_changed {
                    flags |= SWP_NOMOVE;
                }
                if !size_changed {
                    flags |= SWP_NOSIZE;
                }
            }

            // Place the unowned WS_POPUP video window directly behind the transparent WebView2 host.
            SetWindowPos(backing_hwnd, parent_hwnd, pt.x, pt.y, width, height, flags);
        }
    }
}

#[cfg(target_os = "windows")]
unsafe fn create_win32_backing(
    parent: windows_sys::Win32::Foundation::HWND,
    active_video: Arc<AtomicBool>,
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
) -> Result<windows_sys::Win32::Foundation::HWND, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{BOOL, TRUE};
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DwmSetWindowAttribute};
    use windows_sys::Win32::Graphics::Gdi::{BLACK_BRUSH, GetStockObject};
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CS_HREDRAW, CS_VREDRAW, CreateWindowExW, DestroyWindow, RegisterClassW, WNDCLASSW,
        WS_CLIPCHILDREN, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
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
            last_state,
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
            DestroyWindow(hwnd);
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
    wake: Arc<PollerWake>,
    poller_handle: Option<JoinHandle<()>>,
    active_video: Arc<AtomicBool>,
}

pub struct MpvState {
    has_controller: AtomicBool,
    controller: Mutex<Option<MpvController>>,
    pending_shutdown: Mutex<Option<JoinHandle<()>>>,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            has_controller: AtomicBool::new(false),
            controller: Mutex::new(None),
            pending_shutdown: Mutex::new(None),
        }
    }

    fn wait_pending_shutdown(&self) {
        let handle = self
            .pending_shutdown
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        if let Some(h) = handle {
            let _ = h.join();
        }
    }

    fn ensure_controller(
        &self,
        app: &AppHandle,
        window: &WebviewWindow,
    ) -> Result<(), String> {
        if self.has_controller.load(Ordering::Acquire) {
            return Ok(());
        }

        // Ensure any previous video->audio teardown completed before creating a new instance.
        self.wait_pending_shutdown();

        let mut guard = self.controller.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Ok(());
        }

        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        let active_video = Arc::new(AtomicBool::new(false));
        let surface = NativeSurface::create(window, Arc::clone(&active_video))?;
        let wid = surface.wid;

        let mpv = match Mpv::with_initializer(|init| {
            init.set_option("wid", wid)?;
            init.set_option("vo", "gpu")?;
            #[cfg(target_os = "windows")]
            {
                // Prefer native Direct3D 11 flip-model on Windows (zero-copy d3d11va);
                // gracefully fall back to OpenGL if running with an OpenGL-only DLL.
                let _ = init.set_option("gpu-api", "d3d11,opengl");
                let _ = init.set_option("d3d11-flip", "yes");
                let _ = init.set_option("opengl-dwmflush", "auto");
            }
            init.set_option("hwdec", "auto-safe")?;
            let _ = init.set_option("vd-lavc-threads", "0");
            let _ = init.set_option("video-sync", "audio");
            let _ = init.set_option("framedrop", "vo");
            init.set_option("keep-open", "yes")?;
            // `osc` is only registered when libmpv is built with Lua support (`#if HAVE_LUA`).
            let _ = init.set_option("osc", "no");
            init.set_option("osd-level", "0")?;
            init.set_option("input-default-bindings", "no")?;
            init.set_option("input-vo-keyboard", "no")?;
            init.set_option("audio-display", "no")?;
            Ok(())
        }) {
            Ok(instance) => instance,
            Err(e) => {
                // Clean up the native surface if libmpv failed to initialize.
                let detached = surface.begin_detach();
                detached.destroy_after_mpv_exit(window);
                return Err(format!("Failed to initialize libmpv: {e}"));
            }
        };

        let mpv_arc = Arc::new(Mutex::new(mpv));
        let wake = Arc::new(PollerWake::new());

        let poller_mpv = Arc::clone(&mpv_arc);
        let poller_wake = Arc::clone(&wake);
        let poller_app = app.clone();
        let poller_handle = std::thread::spawn(move || {
            let mut last_eof = false;
            let mut last_time = f64::NAN;
            let mut last_duration = f64::NAN;
            let mut last_playing: Option<bool> = None;

            loop {
                // Block with 0% CPU whenever idle or paused unless a command requested a poll.
                let should_reset_cache = {
                    let mut sig = match poller_wake.state.lock() {
                        Ok(g) => g,
                        Err(_) => break,
                    };
                    while !sig.stop && ((!sig.active_media || !sig.playing) && !sig.force_poll) {
                        sig = match poller_wake.cvar.wait(sig) {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                    }
                    if sig.stop {
                        break;
                    }
                    sig.force_poll = false;
                    !sig.active_media
                };

                if should_reset_cache {
                    last_eof = false;
                    last_time = f64::NAN;
                    last_duration = f64::NAN;
                    last_playing = None;
                    continue;
                }

                let mut is_playing = false;
                let mut state_to_emit: Option<MpvPlaybackState> = None;
                let mut errors_to_emit: Vec<String> = Vec::new();
                if let Ok(mpv) = poller_mpv.lock() {
                    // Drain queued events non-blockingly so async loadfile/EndFile/reply errors are surfaced.
                    for _ in 0..32 {
                        match mpv.wait_event(0.0) {
                            Some(Ok(_)) => {}
                            Some(Err(e)) => {
                                errors_to_emit.push(e.to_string());
                            }
                            None => break,
                        }
                    }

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

                let is_stopping = poller_wake
                    .state
                    .lock()
                    .map(|s| s.stop)
                    .unwrap_or(true);
                if !is_stopping {
                    for message in errors_to_emit {
                        let _ = poller_app.emit(
                            "mpv://error",
                            MpvErrorPayload {
                                message,
                                source: "mpv".to_string(),
                            },
                        );
                    }
                }

                if let Some(state) = state_to_emit {
                    let _ = poller_app.emit("mpv://state", state);
                }

                if let Ok(mut sig) = poller_wake.state.lock() {
                    sig.playing = is_playing;
                    if !sig.stop && sig.active_media && sig.playing && !sig.force_poll {
                        let _ = poller_wake
                            .cvar
                            .wait_timeout(sig, Duration::from_millis(120));
                    }
                }
            }
        });

        *guard = Some(MpvController {
            mpv: mpv_arc,
            surface,
            wake,
            poller_handle: Some(poller_handle),
            active_video,
        });
        self.has_controller.store(true, Ordering::Release);
        Ok(())
    }

    pub fn resize_if_active(&self, width: u32, height: u32) {
        if !self.has_controller.load(Ordering::Acquire) {
            return;
        }
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let visible = ctrl.active_video.load(Ordering::Acquire);
            ctrl.surface.resize(width, height, visible);
        }
    }

    /// Stop playback, hide surface immediately, detach subclass, and fully tear down
    /// the poller thread + libmpv instance on a background thread so audio/idle mode
    /// has zero libmpv processes, threads, or GPU resources resident.
    pub fn stop_and_clear(&self, window: &WebviewWindow) {
        let taken = if self.has_controller.load(Ordering::Acquire) {
            self.controller.lock().ok().and_then(|mut g| {
                self.has_controller.store(false, Ordering::Release);
                g.take()
            })
        } else {
            None
        };

        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        if let Some(mut ctrl) = taken {
            ctrl.active_video.store(false, Ordering::Release);
            ctrl.wake.request_stop();
            let detached_surface = ctrl.surface.begin_detach();
            force_redraw_window(window);

            let poller_handle = ctrl.poller_handle.take();
            let mpv_arc = ctrl.mpv;
            let win_clone = window.clone();

            let shutdown_thread = std::thread::spawn(move || {
                if let Some(h) = poller_handle {
                    let _ = h.join();
                }
                if let Ok(mpv) = mpv_arc.lock() {
                    let _ = mpv.command("quit", &[]);
                }
                // Drop libmpv after the poller has exited so no concurrent FFI calls occur.
                drop(mpv_arc);
                // Destroy the backing window only after libmpv's vo=gpu thread has terminated.
                detached_surface.destroy_after_mpv_exit(&win_clone);
            });

            let prev = self
                .pending_shutdown
                .lock()
                .ok()
                .and_then(|mut pending| pending.replace(shutdown_thread));
            if let Some(h) = prev {
                let _ = h.join();
            }
        }
    }

    pub fn sync_window(&self, window: &WebviewWindow) {
        if !self.has_controller.load(Ordering::Acquire) {
            return;
        }
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let active_video = ctrl.active_video.load(Ordering::Acquire);
            if active_video {
                let size = window
                    .inner_size()
                    .unwrap_or(tauri::PhysicalSize::new(1280, 720));
                if let Err(e) = window.set_background_color(Some(VELOX_TRANSPARENT_BG)) {
                    let _ = window.emit(
                        "mpv://error",
                        MpvErrorPayload {
                            message: format!(
                                "No se pudo habilitar transparencia de ventana para el video: {e}"
                            ),
                            source: "window".to_string(),
                        },
                    );
                }
                ctrl.surface.set_visible(true, size.width, size.height);
            } else {
                ctrl.surface.set_visible(false, 0, 0);
                let _ = window.set_background_color(Some(VELOX_IDLE_BG));
            }
            force_redraw_window(window);
        }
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
    state.ensure_controller(&app, &window)
}

#[tauri::command]
pub fn mpv_resize(width: u32, height: u32, state: State<'_, MpvState>) -> Result<(), String> {
    state.resize_if_active(width, height);
    Ok(())
}

#[tauri::command]
pub fn mpv_load(
    path: String,
    is_video: Option<bool>,
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    state.ensure_controller(&app, &window)?;

    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;

    let video_mode = is_video.unwrap_or(true);
    ctrl.active_video.store(video_mode, Ordering::Release);

    if video_mode {
        if let Err(e) = window.set_background_color(Some(VELOX_TRANSPARENT_BG)) {
            let _ = app.emit(
                "mpv://error",
                MpvErrorPayload {
                    message: format!(
                        "No se pudo habilitar transparencia de ventana para el video: {e}"
                    ),
                    source: "window".to_string(),
                },
            );
        }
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
    let load_res = mpv
        .command("loadfile", &[&path, "replace"])
        .and_then(|_| mpv.set_property("pause", false));
    if let Err(e) = load_res {
        ctrl.active_video.store(false, Ordering::Release);
        ctrl.surface.set_visible(false, 0, 0);
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        force_redraw_window(&window);
        return Err(format!("Error al cargar en libmpv: {e}"));
    }

    ctrl.wake.update(|s| {
        s.active_media = true;
        s.playing = true;
        s.force_poll = true;
    });
    Ok(())
}

#[tauri::command]
pub fn mpv_play_pause(play: Option<bool>, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    match play {
        Some(p) => {
            mpv.set_property("pause", !p).map_err(|e| e.to_string())?;
            ctrl.wake.request_poll(Some(p));
            Ok(())
        }
        None => {
            mpv.command("cycle", &["pause"]).map_err(|e| e.to_string())?;
            let paused = mpv.get_property::<bool>("pause").unwrap_or(true);
            ctrl.wake.request_poll(Some(!paused));
            Ok(())
        }
    }
}

#[tauri::command]
pub fn mpv_seek(seconds: f64, relative: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let mode = if relative { "relative" } else { "absolute" };
    let sec_str = format!("{seconds:.3}");
    mpv.command("seek", &[&sec_str, mode])
        .map_err(|e| e.to_string())?;
    ctrl.wake.request_poll(None);
    Ok(())
}

#[tauri::command]
pub fn mpv_frame_step(forward: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let cmd = if forward {
        "frame-step"
    } else {
        "frame-back-step"
    };
    mpv.command(cmd, &[]).map_err(|e| e.to_string())?;
    ctrl.wake.request_poll(Some(false));
    Ok(())
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64, muted: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round();
    mpv.set_property("volume", vol_pct)
        .map_err(|e| e.to_string())?;
    mpv.set_property("mute", muted).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_speed(speed: f64, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.set_property("speed", speed.clamp(0.25, 4.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_loop(looping: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let val = if looping { "inf" } else { "no" };
    mpv.set_property("loop-file", val)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_compressor(enabled: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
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
