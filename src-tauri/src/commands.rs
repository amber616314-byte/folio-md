use crate::{files, searches::Searches};
use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use tauri_plugin_opener::OpenerExt;

#[derive(Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DocumentRequest {
    Read {
        file_path: String,
    },
    Write {
        file_path: String,
        content: String,
        options: Value,
    },
    Create {
        folder_path: String,
        file_name: String,
        initial_content: Option<String>,
    },
    Tree {
        folder_path: String,
    },
    Children {
        dir_path: String,
    },
    Search {
        folder_path: String,
        query: String,
        #[serde(default)]
        mode: files::SearchMode,
        request_id: Option<String>,
    },
    CancelSearch {
        request_id: String,
    },
    Stat {
        target_path: String,
    },
}

async fn blocking(task: impl FnOnce() -> Value + Send + 'static) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn document(
    window: tauri::WebviewWindow,
    searches: tauri::State<'_, Searches>,
    request: DocumentRequest,
) -> Result<Value, String> {
    use DocumentRequest::*;
    match request {
        Read { file_path } => blocking(move || files::read_file(&file_path)).await,
        Write {
            file_path,
            content,
            options,
        } => blocking(move || files::write_file(&file_path, &content, &options)).await,
        Create {
            folder_path,
            file_name,
            initial_content,
        } => {
            blocking(move || {
                files::create_file_in_folder(&folder_path, &file_name, initial_content.as_deref())
            })
            .await
        }
        Tree { folder_path } => blocking(move || files::read_folder_tree(&folder_path)).await,
        Children { dir_path } => blocking(move || files::read_folder_children(&dir_path)).await,
        Search {
            folder_path,
            query,
            mode,
            request_id,
        } => {
            // Register before queuing blocking I/O. Cancellation itself never queues behind it.
            let job = searches.start(window.label(), request_id);
            let flag = job.cancelled.clone();
            blocking(move || files::search_folder(&folder_path, &query, mode, &flag)).await
        }
        CancelSearch { request_id } => Ok(Value::Bool(
            searches.cancel(window.label(), Some(&request_id)),
        )),
        Stat { target_path } => blocking(move || files::stat_path(&target_path)).await,
    }
}

fn media_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "avif" => Some("image/avif"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        "ogg" => Some("audio/ogg"),
        _ => None,
    }
}

#[tauri::command]
pub fn open_attachment(app: tauri::AppHandle, path: String) -> bool {
    let target = Path::new(&path);
    if !target.is_file()
        || (media_type(target).is_none()
            && !target
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf")))
    {
        return false;
    }
    app.opener().open_path(path, None::<&str>).is_ok()
}

pub fn media(query: &str) -> tauri::http::Response<Vec<u8>> {
    let file = url::form_urlencoded::parse(query.as_bytes())
        .find(|(key, _)| key == "path")
        .map(|(_, value)| value.into_owned());
    let response = tauri::http::Response::builder()
        .header("Access-Control-Allow-Origin", "*")
        .header("X-Content-Type-Options", "nosniff")
        .header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'",
        );
    if let Some(file) = file {
        let path = Path::new(&file);
        if let Some(mime) = media_type(path) {
            if path.is_absolute() && path.is_file() {
                if let Ok(bytes) = std::fs::read(path) {
                    return response.header("Content-Type", mime).body(bytes).unwrap();
                }
            }
        }
    }
    response.status(404).body(Vec::new()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn search_requests_accept_legacy_and_cancellable_payloads() {
        let decode = |value| serde_json::from_value::<DocumentRequest>(value).unwrap();
        let legacy = decode(json!({"operation": "search", "folderPath": "x", "query": "y"}));
        assert!(matches!(
            legacy,
            DocumentRequest::Search {
                mode: files::SearchMode::Content,
                request_id: None,
                ..
            }
        ));
        let filename = decode(json!({
            "operation": "search", "folderPath": "x", "query": "y",
            "mode": "filename", "requestId": "r1"
        }));
        assert!(matches!(filename, DocumentRequest::Search {
            mode: files::SearchMode::Filename, request_id: Some(id), ..
        } if id == "r1"));
        let cancel = decode(json!({"operation": "cancelSearch", "requestId": "r1"}));
        assert!(
            matches!(cancel, DocumentRequest::CancelSearch { request_id } if request_id == "r1")
        );
    }
}
