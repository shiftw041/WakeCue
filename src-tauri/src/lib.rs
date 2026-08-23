#![allow(linker_messages)]

use reqwest::{header::HeaderName, Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, str::FromStr, time::Duration};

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![desktop_http_request])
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
    fn desktop_bridge_reaches_local_ollama_when_requested() {
        if std::env::var("WAKECUE_LIVE_OLLAMA_TEST").as_deref() != Ok("1") {
            return;
        }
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
