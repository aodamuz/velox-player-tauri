use tauri::State;

#[cfg(target_os = "windows")]
mod imp {
    use std::sync::{Arc, Condvar, Mutex};
    use std::thread::JoinHandle;
    use windows_sys::Win32::System::Power::{
        ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };

    #[derive(Default)]
    struct KeepAwakeSignal {
        desired: bool,
        shutdown: bool,
    }

    struct Worker {
        handle: JoinHandle<()>,
    }

    /// Holds Windows system and display wake state on one dedicated OS thread.
    /// `SetThreadExecutionState` is tracked per-thread by Windows, so calling
    /// acquire and clear from the exact same thread guarantees the display and
    /// system sleep timers always restore cleanly.
    pub struct KeepAwakeState {
        signal: Arc<(Mutex<KeepAwakeSignal>, Condvar)>,
        worker: Mutex<Option<Worker>>,
    }

    impl KeepAwakeState {
        pub fn new() -> Self {
            Self {
                signal: Arc::new((Mutex::new(KeepAwakeSignal::default()), Condvar::new())),
                worker: Mutex::new(None),
            }
        }

        fn ensure_worker(&self) {
            let Ok(mut guard) = self.worker.lock() else {
                return;
            };
            if guard.is_some() {
                return;
            }
            let pair = Arc::clone(&self.signal);
            if let Ok(handle) = std::thread::Builder::new()
                .name("velox-keep-awake".into())
                .spawn(move || {
                    let (lock, cvar) = &*pair;
                    let mut active = false;
                    loop {
                        let (desired, shutdown) = {
                            let mut sig = match lock.lock() {
                                Ok(g) => g,
                                Err(_) => break,
                            };
                            while !sig.shutdown && sig.desired == active {
                                sig = match cvar.wait(sig) {
                                    Ok(g) => g,
                                    Err(_) => return,
                                };
                            }
                            (sig.desired, sig.shutdown)
                        };

                        if shutdown {
                            break;
                        }

                        if desired != active {
                            let flags = if desired {
                                ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
                            } else {
                                ES_CONTINUOUS
                            };
                            let prev = unsafe { SetThreadExecutionState(flags) };
                            if prev != 0 || !desired {
                                active = desired;
                            } else {
                                eprintln!("[velox] SetThreadExecutionState failed to activate keep-awake");
                            }
                        }
                    }

                    if active {
                        unsafe {
                            let _ = SetThreadExecutionState(ES_CONTINUOUS);
                        }
                    }
                })
            {
                *guard = Some(Worker { handle });
            }
        }

        pub fn set_enabled(&self, enabled: bool) {
            if enabled {
                self.ensure_worker();
            }
            let (lock, cvar) = &*self.signal;
            if let Ok(mut sig) = lock.lock() {
                sig.desired = enabled;
                cvar.notify_all();
            }
        }
    }

    impl Drop for KeepAwakeState {
        fn drop(&mut self) {
            let (lock, cvar) = &*self.signal;
            if let Ok(mut sig) = lock.lock() {
                sig.desired = false;
                sig.shutdown = true;
                cvar.notify_all();
            }
            if let Ok(mut guard) = self.worker.lock()
                && let Some(worker) = guard.take()
            {
                let _ = worker.handle.join();
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub struct KeepAwakeState;

    impl KeepAwakeState {
        pub fn new() -> Self {
            Self
        }

        pub fn set_enabled(&self, _enabled: bool) {}
    }
}

pub use imp::KeepAwakeState;

#[tauri::command]
pub fn set_keep_awake(enabled: bool, state: State<'_, KeepAwakeState>) -> Result<(), String> {
    state.set_enabled(enabled);
    Ok(())
}
