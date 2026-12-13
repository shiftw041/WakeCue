use serde::Serialize;
use std::{
    mem::size_of,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    thread,
};
use windows::{
    core::w,
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM},
        System::{LibraryLoader::GetModuleHandleW, SystemInformation::GetTickCount},
        UI::{
            Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
            Input::{
                GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE,
                RAWINPUTHEADER, RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE,
            },
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
                TranslateMessage, CS_HREDRAW, CS_VREDRAW, HWND_MESSAGE, MSG, WINDOW_EX_STYLE,
                WINDOW_STYLE, WM_INPUT, WNDCLASSW,
            },
        },
    },
};

const RI_KEY_BREAK: u16 = 0x0001;
const MOUSE_BUTTON_DOWN_MASK: u16 = 0x0001 | 0x0004 | 0x0010 | 0x0040 | 0x0100;
const MOUSE_WHEEL_MASK: u16 = 0x0400 | 0x0800;

static RAW_INPUT_STATE: OnceLock<Arc<RawInputState>> = OnceLock::new();

#[derive(Default)]
pub struct RawInputState {
    enabled: AtomicBool,
    registered: AtomicBool,
    key_presses: AtomicU64,
    mouse_moves: AtomicU64,
    mouse_distance: AtomicU64,
    mouse_clicks: AtomicU64,
    scroll_events: AtomicU64,
    error: Mutex<Option<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInputSnapshot {
    pub supported: bool,
    pub enabled: bool,
    pub key_presses: u64,
    pub mouse_moves: u64,
    pub mouse_distance: u64,
    pub mouse_clicks: u64,
    pub scroll_events: u64,
    pub idle_ms: Option<u64>,
    pub error: Option<String>,
}

impl RawInputState {
    fn record_keyboard(&self, flags: u16) {
        if self.enabled.load(Ordering::Relaxed) && flags & RI_KEY_BREAK == 0 {
            self.key_presses.fetch_add(1, Ordering::Relaxed);
        }
    }

    fn record_mouse(&self, dx: i32, dy: i32, button_flags: u16) {
        if !self.enabled.load(Ordering::Relaxed) {
            return;
        }
        if dx != 0 || dy != 0 {
            self.mouse_moves.fetch_add(1, Ordering::Relaxed);
            let distance = u64::from(dx.unsigned_abs()) + u64::from(dy.unsigned_abs());
            self.mouse_distance.fetch_add(distance, Ordering::Relaxed);
        }
        if button_flags & MOUSE_BUTTON_DOWN_MASK != 0 {
            self.mouse_clicks.fetch_add(1, Ordering::Relaxed);
        }
        if button_flags & MOUSE_WHEEL_MASK != 0 {
            self.scroll_events.fetch_add(1, Ordering::Relaxed);
        }
    }

    fn reset(&self) {
        self.key_presses.store(0, Ordering::Relaxed);
        self.mouse_moves.store(0, Ordering::Relaxed);
        self.mouse_distance.store(0, Ordering::Relaxed);
        self.mouse_clicks.store(0, Ordering::Relaxed);
        self.scroll_events.store(0, Ordering::Relaxed);
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.reset();
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    pub fn snapshot(&self) -> DesktopInputSnapshot {
        DesktopInputSnapshot {
            supported: self.registered.load(Ordering::Relaxed),
            enabled: self.enabled.load(Ordering::Relaxed),
            key_presses: self.key_presses.swap(0, Ordering::Relaxed),
            mouse_moves: self.mouse_moves.swap(0, Ordering::Relaxed),
            mouse_distance: self.mouse_distance.swap(0, Ordering::Relaxed),
            mouse_clicks: self.mouse_clicks.swap(0, Ordering::Relaxed),
            scroll_events: self.scroll_events.swap(0, Ordering::Relaxed),
            idle_ms: system_idle_ms(),
            error: self.error.lock().ok().and_then(|value| value.clone()),
        }
    }
}

unsafe extern "system" fn raw_input_window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_INPUT {
        if let Some(state) = RAW_INPUT_STATE.get() {
            let mut byte_count = 0u32;
            let header_size = size_of::<RAWINPUTHEADER>() as u32;
            let handle = HRAWINPUT(lparam.0 as *mut core::ffi::c_void);
            let _ = GetRawInputData(handle, RID_INPUT, None, &mut byte_count, header_size);
            if byte_count >= size_of::<RAWINPUT>() as u32 {
                let mut buffer = vec![0u8; byte_count as usize];
                let read = GetRawInputData(
                    handle,
                    RID_INPUT,
                    Some(buffer.as_mut_ptr().cast()),
                    &mut byte_count,
                    header_size,
                );
                if read == byte_count {
                    let input = &*(buffer.as_ptr().cast::<RAWINPUT>());
                    if input.header.dwType == RIM_TYPEKEYBOARD.0 {
                        let keyboard = input.data.keyboard;
                        state.record_keyboard(keyboard.Flags);
                    } else if input.header.dwType == RIM_TYPEMOUSE.0 {
                        let mouse = input.data.mouse;
                        let buttons = mouse.Anonymous.Anonymous;
                        state.record_mouse(mouse.lLastX, mouse.lLastY, buttons.usButtonFlags);
                    }
                }
            }
        }
    }
    DefWindowProcW(hwnd, message, wparam, lparam)
}

fn set_error(state: &RawInputState, message: impl Into<String>) {
    if let Ok(mut error) = state.error.lock() {
        *error = Some(message.into());
    }
}

fn run_message_window(state: Arc<RawInputState>) -> Result<(), String> {
    unsafe {
        let module = GetModuleHandleW(None).map_err(|error| error.to_string())?;
        let instance = HINSTANCE(module.0);
        let class = w!("WakeCueRawInputWindow");
        let window_class = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(raw_input_window_proc),
            hInstance: instance,
            lpszClassName: class,
            ..Default::default()
        };
        if RegisterClassW(&window_class) == 0 {
            return Err("无法注册后台输入窗口".to_string());
        }
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            class,
            w!("WakeCue Raw Input"),
            WINDOW_STYLE::default(),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(instance),
            None,
        )
        .map_err(|error| error.to_string())?;
        let devices = [
            RAWINPUTDEVICE {
                usUsagePage: 0x01,
                usUsage: 0x02,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            },
            RAWINPUTDEVICE {
                usUsagePage: 0x01,
                usUsage: 0x06,
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            },
        ];
        RegisterRawInputDevices(&devices, size_of::<RAWINPUTDEVICE>() as u32)
            .map_err(|error| error.to_string())?;
        state.registered.store(true, Ordering::Relaxed);

        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    Ok(())
}

fn system_idle_ms() -> Option<u64> {
    unsafe {
        let mut input = LASTINPUTINFO {
            cbSize: size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        GetLastInputInfo(&mut input)
            .as_bool()
            .then(|| u64::from(GetTickCount().wrapping_sub(input.dwTime)))
    }
}

pub fn start_raw_input_sampler() -> Arc<RawInputState> {
    let state = Arc::new(RawInputState::default());
    let _ = RAW_INPUT_STATE.set(state.clone());
    let worker_state = state.clone();
    thread::Builder::new()
        .name("wakecue-raw-input".to_string())
        .spawn(move || {
            if let Err(error) = run_message_window(worker_state.clone()) {
                set_error(&worker_state, error);
            }
        })
        .expect("failed to start WakeCue raw input thread");
    state
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aggregate_snapshot_never_contains_key_identity() {
        let state = RawInputState::default();
        state.registered.store(true, Ordering::Relaxed);
        state.set_enabled(true);
        state.record_keyboard(0);
        state.record_keyboard(RI_KEY_BREAK);
        state.record_mouse(4, -3, 0x0001 | 0x0400);
        let snapshot = state.snapshot();
        assert_eq!(snapshot.key_presses, 1);
        assert_eq!(snapshot.mouse_moves, 1);
        assert_eq!(snapshot.mouse_distance, 7);
        assert_eq!(snapshot.mouse_clicks, 1);
        assert_eq!(snapshot.scroll_events, 1);
        assert_eq!(state.snapshot().key_presses, 0);
    }
}
