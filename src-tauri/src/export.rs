use crate::files::atomic_write;
use std::path::PathBuf;

#[tauri::command]
pub async fn export_document(
    app: tauri::AppHandle,
    file_path: PathBuf,
    html: String,
    format: String,
) -> Result<bool, String> {
    if !file_path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(&format))
        || !matches!(format.as_str(), "html" | "pdf" | "png")
    {
        return Err(format!("Expected a .{format} file"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, truncated) = if format == "html" {
            (html.into_bytes(), false)
        } else {
            #[cfg(windows)]
            {
                webview::render(&app, &html, &format).map_err(|e| e.to_string())?
            }
            #[cfg(not(windows))]
            {
                return Err("PDF and PNG export require Windows WebView2".to_owned());
            }
        };
        atomic_write(&file_path, &bytes).map_err(|e| e.to_string())?;
        Ok(truncated)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod webview {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::{json, Value};
    use std::{fs, path::Path, sync::mpsc, time::Duration};
    use tauri::{
        webview::PageLoadEvent, AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    };
    use webview2_com::{
        CallDevToolsProtocolMethodCompletedHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
        },
        PrintToPdfCompletedHandler,
    };
    use windows_core::{Interface, HSTRING};

    type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
    const TIMEOUT: Duration = Duration::from_secs(30);
    const POLICY: &str = r#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">"#;

    // All WebView2 calls run on the UI thread. Only the export worker waits for completion.
    fn devtools(view: &WebviewWindow, method: &'static str, params: Value) -> Result<Value> {
        let (send, receive) = mpsc::channel();
        view.with_webview(move |native| unsafe {
            let reply = send.clone();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |status, data| {
                    let _ = reply.send(status.map(|_| data));
                    Ok(())
                },
            ));
            let result = native.controller().CoreWebView2().and_then(|web| {
                web.CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &handler,
                )
            });
            if let Err(err) = result {
                let _ = send.send(Err(err));
            }
        })?;
        Ok(serde_json::from_str(&receive.recv_timeout(TIMEOUT)??)?)
    }

    fn print_pdf(view: &WebviewWindow, path: &Path, landscape: bool) -> Result<Vec<u8>> {
        let (send, receive) = mpsc::channel();
        let destination = HSTRING::from(path.as_os_str());
        view.with_webview(move |native| unsafe {
            let reply = send.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |status, success| {
                let _ = reply.send(status.map(|_| success));
                Ok(())
            }));
            let print = || -> windows_core::Result<()> {
                let settings = native
                    .environment()
                    .cast::<ICoreWebView2Environment6>()?
                    .CreatePrintSettings()?;
                settings.SetPageWidth(210.0 / 25.4)?;
                settings.SetPageHeight(297.0 / 25.4)?;
                settings.SetShouldPrintBackgrounds(true)?;
                if landscape {
                    settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE)?;
                }
                native
                    .controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_7>()?
                    .PrintToPdf(&destination, &settings, &handler)
            };
            if let Err(err) = print() {
                let _ = send.send(Err(err));
            }
        })?;
        if !receive.recv_timeout(TIMEOUT)?? {
            return Err("WebView2 could not print PDF".into());
        }
        Ok(fs::read(path)?)
    }

    pub fn render(app: &AppHandle, html: &str, format: &str) -> Result<(Vec<u8>, bool)> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("document.html");
        if !html.contains("<head>") {
            return Err("Missing export document head".into());
        }
        fs::write(
            &file,
            html.replacen("<head>", &format!("<head>{POLICY}"), 1),
        )?;
        let url = url::Url::from_file_path(&file).map_err(|_| "Invalid export path")?;
        let (send, loaded) = mpsc::channel();
        let view = WebviewWindowBuilder::new(app, "print", WebviewUrl::External(url.clone()))
            .inner_size(760., 900.)
            .visible(false)
            .focused(false)
            .on_navigation(move |target| *target == url)
            .on_page_load(move |_, page| {
                if page.event() == PageLoadEvent::Finished {
                    let _ = send.send(());
                }
            })
            .build()?;
        let capture = || -> Result<(Vec<u8>, bool)> {
            loaded.recv_timeout(TIMEOUT)?;
            let size = devtools(
                &view,
                "Runtime.evaluate",
                json!({
                    "expression": "document.fonts.ready.then(() => document.querySelector('main').scrollHeight)",
                    "awaitPromise": true, "returnByValue": true
                }),
            )?;
            let height = size["result"]["value"]
                .as_u64()
                .ok_or("Cannot measure export page")?;
            if format == "pdf" {
                let pdf = print_pdf(
                    &view,
                    &dir.path().join("document.pdf"),
                    html.contains("data-pdf-landscape=\"true\""),
                )?;
                return Ok((pdf, false));
            }
            let target = height.clamp(200, 16000);
            let scale = match target {
                ..=8000 => 2.0,
                ..=14000 => 1.5,
                _ => 1.0,
            };
            devtools(
                &view,
                "Emulation.setDeviceMetricsOverride",
                json!({
                    "width": 760, "height": target, "deviceScaleFactor": scale, "mobile": false
                }),
            )?;
            let image = devtools(
                &view,
                "Page.captureScreenshot",
                json!({
                    "format": "png", "captureBeyondViewport": true,
                    "clip": {"x": 0, "y": 0, "width": 760, "height": target, "scale": 1}
                }),
            )?;
            let bytes = STANDARD.decode(image["data"].as_str().ok_or("No image captured")?)?;
            Ok((bytes, height > target))
        };
        let result = capture();
        let _ = view.destroy();
        result
    }
}
