#![allow(linker_messages)]

mod chat;

#[cfg(windows)]
mod desktop_windows;
#[cfg(windows)]
mod input_windows;
#[cfg(windows)]
mod speech;

use reqwest::{header::HeaderName, Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    str::FromStr,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewWindow,
};

#[cfg(windows)]
use input_windows::{start_raw_input_sampler, DesktopInputSnapshot, RawInputState};

struct DesktopState {
    close_behavior: Mutex<String>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            close_behavior: Mutex::new("ask".to_string()),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverlayTask {
    title: String,
    project: String,
    current: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverlayPayload {
    risk: u8,
    status: String,
    monitoring: bool,
    input_source: String,
    tasks: Vec<OverlayTask>,
    alert: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopRuntimeInfo {
    desktop: bool,
    executable_directory: String,
    data_directory: String,
    installed: bool,
    uninstaller_available: bool,
    autostart_enabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopHttpRequest {
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
}

#[derive(Serialize)]
struct DesktopHttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

fn is_allowed_url(url: &Url) -> bool {
    let path = url.path();
    let ollama = matches!(url.scheme(), "http" | "https")
        && url
            .host_str()
            .is_some_and(|host| matches!(host, "localhost" | "127.0.0.1" | "::1"))
        && matches!(path, "/api/tags" | "/api/chat");
    let todoist = url.scheme() == "https"
        && url.host_str() == Some("api.todoist.com")
        && path.starts_with("/api/v1/");
    ollama || todoist
}

fn is_allowed_header(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "accept" | "authorization" | "content-type"
    )
}

#[tauri::command]
async fn desktop_http_request(request: DesktopHttpRequest) -> Result<DesktopHttpResponse, String> {
    let url = Url::parse(&request.url).map_err(|_| "请求地址无效".to_string())?;
    if !is_allowed_url(&url) {
        return Err("桌面版阻止了未授权的网络地址".to_string());
    }
    let method =
        Method::from_bytes(request.method.as_bytes()).map_err(|_| "请求方法无效".to_string())?;
    if !matches!(method, Method::GET | Method::POST) {
        return Err("桌面版只允许读取和模型提问请求".to_string());
    }

    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(50))
        .build()
        .map_err(|_| "桌面网络组件初始化失败".to_string())?;
    let mut builder = client.request(method, url);
    for (name, value) in request.headers {
        if !is_allowed_header(&name) {
            continue;
        }
        let header = HeaderName::from_str(&name).map_err(|_| "请求头无效".to_string())?;
        builder = builder.header(header, value);
    }
    if let Some(body) = request.body {
        builder = builder.body(body);
    }
    let response = builder.send().await.map_err(|error| {
        if error.is_timeout() {
            "桌面网络请求超时".to_string()
        } else {
            "桌面网络请求失败".to_string()
        }
    })?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|value| (name.to_string(), value.to_string()))
        })
        .collect();
    let body = response
        .text()
        .await
        .map_err(|_| "桌面网络响应读取失败".to_string())?;
    Ok(DesktopHttpResponse {
        status,
        headers,
        body,
    })
}

#[cfg(windows)]
#[tauri::command]
fn desktop_input_snapshot(state: State<'_, Arc<RawInputState>>) -> DesktopInputSnapshot {
    state.snapshot()
}

#[cfg(windows)]
#[tauri::command]
fn set_desktop_input_monitoring(enabled: bool, state: State<'_, Arc<RawInputState>>) {
    state.set_enabled(enabled);
}

fn show_main_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    let _ = window.unminimize();
    window.set_focus().map_err(|error| error.to_string())
}

fn overlay_size(mode: &str) -> LogicalSize<f64> {
    match mode {
        "hover" => LogicalSize::new(220.0, 64.0),
        "expanded" => LogicalSize::new(320.0, 360.0),
        "alert" => LogicalSize::new(320.0, 230.0),
        _ => LogicalSize::new(64.0, 64.0),
    }
}

fn position_overlay_initial(window: &WebviewWindow) -> tauri::Result<()> {
    if let Some(monitor) = window.current_monitor()? {
        let factor = monitor.scale_factor();
        let monitor_size = monitor.size();
        let monitor_position = monitor.position();
        let right = monitor_position.x as f64 / factor + monitor_size.width as f64 / factor;
        let bottom = monitor_position.y as f64 / factor + monitor_size.height as f64 / factor;
        window.set_position(LogicalPosition::new(right - 27.0, bottom - 120.0))?;
    }
    Ok(())
}

fn position_overlay(window: &WebviewWindow, mode: &str) -> tauri::Result<()> {
    if let Some(monitor) = window.current_monitor()? {
        let factor = monitor.scale_factor();
        let monitor_size = monitor.size();
        let monitor_position = monitor.position();
        let left = monitor_position.x as f64 / factor;
        let top = monitor_position.y as f64 / factor;
        let right = left + monitor_size.width as f64 / factor;
        let bottom = top + monitor_size.height as f64 / factor;
        let size = overlay_size(mode);
        let current = window.outer_position()?;
        let current_x = current.x as f64 / factor;
        let current_y = current.y as f64 / factor;
        let dock_left = current_x + size.width / 2.0 < left + (right - left) / 2.0;
        let x = if mode == "idle" {
            let visible_edge = 27.0;
            if dock_left {
                left - size.width + visible_edge
            } else {
                right - visible_edge
            }
        } else if dock_left {
            left + 8.0
        } else {
            right - size.width - 8.0
        };
        let default_y = bottom - size.height - 56.0;
        let y = if current_y < top || current_y > bottom - 40.0 {
            default_y
        } else {
            current_y.min(bottom - size.height - 48.0).max(top + 8.0)
        };
        window.set_position(LogicalPosition::new(x, y))?;
    }
    Ok(())
}

#[tauri::command]
fn show_main(app: AppHandle) -> Result<(), String> {
    show_main_window(&app)
}

#[tauri::command]
fn hide_main(app: AppHandle) -> Result<(), String> {
    app.get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?
        .hide()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_close_behavior(behavior: String, state: State<'_, DesktopState>) -> Result<(), String> {
    if !matches!(behavior.as_str(), "ask" | "tray" | "exit") {
        return Err("关闭行为无效".to_string());
    }
    *state
        .close_behavior
        .lock()
        .map_err(|_| "关闭设置不可用".to_string())? = behavior;
    Ok(())
}

#[tauri::command]
fn set_overlay_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    let window = app
        .get_webview_window("overlay")
        .ok_or_else(|| "悬浮窗不存在".to_string())?;
    if visible {
        window
            .set_size(overlay_size("idle"))
            .map_err(|error| error.to_string())?;
        position_overlay(&window, "idle").map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
    } else {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_overlay_mode(app: AppHandle, mode: String) -> Result<(), String> {
    if !matches!(mode.as_str(), "idle" | "hover" | "expanded" | "alert") {
        return Err("悬浮窗状态无效".to_string());
    }
    let window = app
        .get_webview_window("overlay")
        .ok_or_else(|| "悬浮窗不存在".to_string())?;
    window
        .set_size(overlay_size(&mode))
        .map_err(|error| error.to_string())?;
    position_overlay(&window, &mode).map_err(|error| error.to_string())
}

#[tauri::command]
fn show_overlay_context_menu(
    app: AppHandle,
    expanded: bool,
    monitoring: bool,
) -> Result<(), String> {
    let open = MenuItem::with_id(&app, "overlay-open", "打开醒点", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let tasks_label = if expanded {
        "收起待办"
    } else {
        "展开待办"
    };
    let tasks = MenuItem::with_id(
        &app,
        "overlay-toggle-tasks",
        tasks_label,
        true,
        None::<&str>,
    )
    .map_err(|error| error.to_string())?;
    let monitoring_label = if monitoring {
        "暂停监控"
    } else {
        "恢复监控"
    };
    let monitoring = MenuItem::with_id(
        &app,
        "overlay-toggle-monitoring",
        monitoring_label,
        true,
        None::<&str>,
    )
    .map_err(|error| error.to_string())?;
    let hide = MenuItem::with_id(&app, "overlay-hide", "隐藏悬浮窗", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let quit = MenuItem::with_id(&app, "overlay-exit", "退出醒点", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let menu = Menu::with_items(&app, &[&open, &tasks, &monitoring, &hide, &quit])
        .map_err(|error| error.to_string())?;
    app.get_webview_window("overlay")
        .ok_or_else(|| "悬浮窗不存在".to_string())?
        .popup_menu(&menu)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn update_overlay(app: AppHandle, payload: OverlayPayload) -> Result<(), String> {
    app.emit_to("overlay", "wakecue-overlay-update", payload)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn overlay_response(app: AppHandle, action: String) -> Result<(), String> {
    if !matches!(action.as_str(), "continue" | "rest" | "dnd") {
        return Err("提醒响应无效".to_string());
    }
    app.emit_to("main", "wakecue-overlay-response", action)
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
#[tauri::command]
fn desktop_runtime_info(app: AppHandle) -> Result<DesktopRuntimeInfo, String> {
    let executable_directory = desktop_windows::executable_directory()?;
    let data_directory = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    let uninstaller_available = desktop_windows::uninstaller_path().is_some();
    Ok(DesktopRuntimeInfo {
        desktop: true,
        executable_directory: executable_directory.display().to_string(),
        data_directory: data_directory.display().to_string(),
        installed: uninstaller_available,
        uninstaller_available,
        autostart_enabled: desktop_windows::autostart_enabled(),
    })
}

#[cfg(windows)]
#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    desktop_windows::set_autostart(enabled)
}

#[cfg(windows)]
#[tauri::command]
fn open_runtime_path(app: AppHandle, kind: String) -> Result<(), String> {
    let path = match kind.as_str() {
        "program" => desktop_windows::executable_directory()?,
        "data" => app
            .path()
            .app_local_data_dir()
            .map_err(|error| error.to_string())?,
        _ => return Err("目录类型无效".to_string()),
    };
    desktop_windows::open_directory(path)
}

#[cfg(windows)]
#[tauri::command]
fn launch_uninstaller(app: AppHandle) -> Result<(), String> {
    desktop_windows::launch_uninstaller()?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    app.exit(0);
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "打开醒点", true, None::<&str>)?;
    let monitoring = MenuItem::with_id(
        app,
        "toggle-monitoring",
        "暂停或恢复监控",
        true,
        None::<&str>,
    )?;
    let overlay = MenuItem::with_id(
        app,
        "toggle-overlay",
        "显示或隐藏悬浮窗",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "退出醒点", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &monitoring, &overlay, &quit])?;
    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("醒点 WakeCue")
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                let _ = show_main_window(app);
            }
            "toggle-monitoring" => {
                let _ = app.emit_to("main", "wakecue-tray-action", "toggle-monitoring");
            }
            "toggle-overlay" => {
                let _ = app.emit_to("main", "wakecue-tray-action", "toggle-overlay");
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    let raw_input = start_raw_input_sampler();

    let builder = tauri::Builder::default().manage(DesktopState::default());
    #[cfg(windows)]
    let builder = builder.manage(raw_input);

    builder
        .invoke_handler(tauri::generate_handler![
            desktop_http_request,
            speech::local_speech,
            chat::chat_question,
            desktop_input_snapshot,
            set_desktop_input_monitoring,
            show_main,
            hide_main,
            set_close_behavior,
            set_overlay_visible,
            set_overlay_mode,
            show_overlay_context_menu,
            update_overlay,
            overlay_response,
            desktop_runtime_info,
            set_autostart,
            open_runtime_path,
            launch_uninstaller,
            exit_app
        ])
        .setup(|app| {
            create_tray(app.handle())?;
            if let Some(overlay) = app.get_webview_window("overlay") {
                let _ = overlay.set_size(overlay_size("idle"));
                let _ = position_overlay_initial(&overlay);
                overlay.on_menu_event(|window, event| match event.id().as_ref() {
                    "overlay-open" => {
                        let _ = show_main_window(window.app_handle());
                    }
                    "overlay-toggle-tasks" => {
                        let _ = window.emit("wakecue-overlay-toggle-tasks", ());
                    }
                    "overlay-toggle-monitoring" => {
                        let _ = window.app_handle().emit_to(
                            "main",
                            "wakecue-tray-action",
                            "toggle-monitoring",
                        );
                    }
                    "overlay-hide" => {
                        let _ = window.app_handle().emit_to(
                            "main",
                            "wakecue-tray-action",
                            "hide-overlay",
                        );
                    }
                    "overlay-exit" => window.app_handle().exit(0),
                    _ => {}
                });
            }
            if std::env::args().any(|argument| argument == "--background") {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let behavior = window
                    .state::<DesktopState>()
                    .close_behavior
                    .lock()
                    .map(|value| value.clone())
                    .unwrap_or_else(|_| "ask".to_string());
                match behavior.as_str() {
                    "exit" => window.app_handle().exit(0),
                    "tray" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    _ => {
                        api.prevent_close();
                        let _ = window.emit("wakecue-close-requested", ());
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("WakeCue desktop runtime failed");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_wakecue_network_boundaries() {
        assert!(is_allowed_url(
            &Url::parse("http://127.0.0.1:11434/api/tags").unwrap()
        ));
        assert!(is_allowed_url(
            &Url::parse("https://api.todoist.com/api/v1/tasks?limit=200").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("http://127.0.0.1:11434/api/delete").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("https://example.com/api/v1/tasks").unwrap()
        ));
    }

    #[test]
    #[ignore = "requires local Ollama with qwen3.5:0.8b"]
    fn desktop_bridge_reaches_local_ollama_when_requested() {
        let response = tauri::async_runtime::block_on(desktop_http_request(DesktopHttpRequest {
            url: "http://127.0.0.1:11434/api/tags".to_string(),
            method: "GET".to_string(),
            headers: HashMap::from([("accept".to_string(), "application/json".to_string())]),
            body: None,
        }))
        .expect("local Ollama should be reachable through the desktop bridge");
        assert_eq!(response.status, 200);
        assert!(response.body.contains("qwen3.5:0.8b"));
    }
}
