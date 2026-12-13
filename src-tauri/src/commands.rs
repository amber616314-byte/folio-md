use crate::files;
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
    },
    Stat {
        target_path: String,
    },
}

#[tauri::command]
pub async fn document(request: DocumentRequest) -> Result<Value, String> {
    use DocumentRequest::*;
    tauri::async_runtime::spawn_blocking(move || match request {
        Read { file_path } => files::read_file(&file_path),
        Write {
            file_path,
            content,
            options,
        } => files::write_file(&file_path, &content, &options),
        Create {
            folder_path,
            file_name,
            initial_content,
        } => files::create_file_in_folder(&folder_path, &file_name, initial_content.as_deref()),
        Tree { folder_path } => files::read_folder_tree(&folder_path),
        Children { dir_path } => files::read_folder_children(&dir_path),
        Search { folder_path, query } => files::search_folder_content(&folder_path, &query),
        Stat { target_path } => files::stat_path(&target_path),
    })
    .await
    .map_err(|e| e.to_string())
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
