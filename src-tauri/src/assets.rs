use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    error::Error,
    fs::{self, File},
    io::{Cursor, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        LazyLock, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use crate::files::atomic_write;

type AssetResult<T> = Result<T, Box<dyn Error + Send + Sync>>;
const MB: usize = 1024 * 1024;
const LIMIT: usize = 25 * MB;
const THEME_IMAGES: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "svg"];

fn now() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}

fn read_limited(reader: impl Read, limit: usize) -> AssetResult<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err("Asset exceeds the size limit".into());
    }
    Ok(bytes)
}

fn safe_name(raw: &str, fallback: &str) -> String {
    let name: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| if r#"\/:*?"<>|"#.contains(c) { '-' } else { c })
        .collect();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name: String = name.trim_matches(['.', ' ']).chars().take(80).collect();
    let name = name.trim_end_matches(['.', ' ']);
    static RESERVED: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)").unwrap());
    if name.is_empty() {
        fallback.to_owned()
    } else if RESERVED.is_match(name) {
        format!("_{name}")
    } else {
        name.to_owned()
    }
}

fn image_extension(mime: &str, name: &Path, data: &[u8]) -> AssetResult<String> {
    let kind = mime
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let ext = match kind.as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/svg+xml" => "svg",
        "image/x-ms-bmp" => "bmp",
        "image/png" | "image/gif" | "image/webp" | "image/bmp" | "image/avif" => &kind[6..],
        _ => {
            let ext = extension(name);
            if THEME_IMAGES.contains(&ext.as_str()) || matches!(ext.as_str(), "bmp" | "avif") {
                return Ok(ext);
            }
            match data {
                [0x89, b'P', b'N', b'G', ..] => "png",
                [0xff, 0xd8, 0xff, ..] => "jpg",
                [b'G', b'I', b'F', b'8', ..] => "gif",
                [b'B', b'M', ..] => "bmp",
                _ if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") => "webp",
                _ => return Err("Unsupported image format".into()),
            }
        }
    };
    Ok(ext.into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    document_path: PathBuf,
    source_path: Option<PathBuf>,
    file_name: Option<String>,
    mime_type: Option<String>,
    data_base64: Option<String>,
}

fn save_image(payload: ImageInput) -> AssetResult<Value> {
    let doc = payload.document_path;
    if doc.as_os_str().is_empty() {
        return Ok(json!({"ok": false, "needsSave": true}));
    }
    let parent = doc
        .parent()
        .filter(|p| p.is_dir())
        .ok_or("Missing document folder")?;
    let stem = safe_name(
        &doc.file_stem().unwrap_or_default().to_string_lossy(),
        "document",
    );
    let dir = parent.join("assets").join(&stem);
    let result = |name: &str, alt: &str, reused: bool| {
        json!({
            "ok": true, "absolutePath": dir.join(name), "relativePath": format!("./assets/{stem}/{name}"),
            "fileName": name, "alt": alt, "reused": reused,
        })
    };

    let source = payload.source_path.as_deref();
    let name =
        source.unwrap_or_else(|| Path::new(payload.file_name.as_deref().unwrap_or_default()));
    let raw = name.file_stem().unwrap_or_default().to_string_lossy();
    let (ext, bytes) = if let Some(path) = source {
        let ext = image_extension("", path, &[])?;
        let meta = path.metadata()?;
        if !meta.is_file() || meta.len() == 0 || meta.len() > LIMIT as u64 {
            return Err("Expected a non-empty image of at most 25 MB".into());
        }
        if dir.is_dir() && path.canonicalize()?.parent() == Some(dir.canonicalize()?.as_path()) {
            return Ok(result(
                &path.file_name().unwrap_or_default().to_string_lossy(),
                &raw,
                true,
            ));
        }
        (ext, read_limited(File::open(path)?, LIMIT)?)
    } else {
        let data = payload.data_base64.as_deref().ok_or("Missing image data")?;
        let data = data
            .split_once(',')
            .map_or(data, |(_, encoded)| encoded)
            .trim();
        if data.len() > LIMIT.div_ceil(3) * 4 {
            return Err("Image exceeds 25 MB".into());
        }
        let bytes = BASE64.decode(data)?;
        let ext = image_extension(
            payload.mime_type.as_deref().unwrap_or_default(),
            name,
            &bytes,
        )?;
        (ext, bytes)
    };
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err("Expected a non-empty image of at most 25 MB".into());
    }

    static GENERIC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(image|blob|paste|pasted(?:[-_ ]?image)?|screenshot)?$").unwrap()
    });
    let generic = source.is_none() && GENERIC.is_match(raw.trim());
    let fallback = format!("image-{}", now().as_millis());
    let base = if generic {
        fallback
    } else {
        safe_name(&raw, &fallback)
    };
    fs::create_dir_all(&dir)?;
    for i in 0..10000 {
        let name = if i == 0 {
            format!("{base}.{ext}")
        } else {
            format!("{base}-{i}.{ext}")
        };
        let path = dir.join(&name);
        let mut file = match File::create_new(&path) {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.into()),
        };
        if let Err(err) = file.write_all(&bytes) {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(err.into());
        }
        return Ok(result(&name, if generic { "image" } else { &base }, false));
    }
    Err("Could not allocate an image name".into())
}

#[tauri::command]
pub async fn save_image_asset(payload: ImageInput) -> Result<Value, String> {
    save_image(payload).map_err(|e| e.to_string())
}

static COLOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)^(?:#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})|",
        r"(?:rgba?\(\s*\d{1,3}(?:\.\d+)?(?:\s*,\s*\d{1,3}(?:\.\d+)?){2}|",
        r"hsla?\(\s*\d{1,3}(?:\.\d+)?(?:deg)?(?:\s*,\s*\d{1,3}(?:\.\d+)?%){2})",
        r"(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$"
    ))
    .unwrap()
});

fn validate_svg(bytes: &[u8]) -> AssetResult<()> {
    static SCRIPT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)<script\b|\bon\w+\s*=|javascript:").unwrap());
    if SCRIPT.is_match(std::str::from_utf8(bytes)?) {
        return Err("Scripts are not allowed in theme artwork".into());
    }
    Ok(())
}

fn relative_path(name: &str) -> AssetResult<()> {
    if name.contains([':', '\0', '\\'])
        || name
            .split('/')
            .any(|s| s.is_empty() || s.ends_with(['.', ' ']) || safe_name(s, "") != s)
    {
        return Err(format!("Invalid theme path: {name}").into());
    }
    Ok(())
}

fn validate_asset(asset: &str, video: bool) -> AssetResult<()> {
    if !video && asset.starts_with("data:image/") {
        let (mime, data) = asset.split_once(";base64,").ok_or("Invalid inline image")?;
        if asset.len() > 4 * MB
            || !matches!(
                &mime[11..],
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg+xml"
            )
        {
            return Err("Invalid inline image".into());
        }
        let bytes = BASE64.decode(data.split_whitespace().collect::<String>())?;
        if mime == "data:image/svg+xml" {
            validate_svg(&bytes)?;
        }
        return Ok(());
    }
    relative_path(asset)?;
    let ext = extension(Path::new(asset));
    let supported = if video {
        matches!(ext.as_str(), "mp4" | "webm")
    } else {
        THEME_IMAGES.contains(&ext.as_str())
    };
    if !supported {
        return Err(format!("Invalid background asset: {asset}").into());
    }
    Ok(())
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default().trim()
}

fn theme_manifest(bytes: &[u8]) -> AssetResult<Value> {
    let raw: Value = serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes))?;
    let name: String = text(&raw["name"]).chars().take(40).collect();
    let mode = text(&raw["mode"]);
    if name.is_empty() || !matches!(mode, "light" | "dark") {
        return Err("Theme requires a name and a light or dark mode".into());
    }
    static SLUG: LazyLock<Regex> = LazyLock::new(|| Regex::new("[^a-z0-9_-]+").unwrap());
    let id = text(&raw["id"]);
    let input = if id.is_empty() { &name } else { id }.to_ascii_lowercase();
    let mut id: String = SLUG
        .replace_all(&input, "-")
        .trim_matches('-')
        .chars()
        .take(40)
        .collect();
    if id.is_empty() {
        id = format!("theme-{}", now().as_millis());
    } else if matches!(
        id.as_str(),
        "claude-light" | "claude-dark" | "sepia" | "midnight"
    ) {
        id = format!("custom-{id}");
    }
    let radius = match text(&raw["radius"]) {
        "sharp" => "sharp",
        "rounded" => "rounded",
        _ => "soft",
    };
    let mut manifest = json!({
        "$schema": "folio-theme/v1", "id": id, "name": name, "mode": mode, "radius": radius
    });
    for (key, max) in [("nameZh", 40), ("author", 60), ("description", 200)] {
        let value = text(&raw[key]);
        if !value.is_empty() {
            manifest[key] = Value::String(value.chars().take(max).collect());
        }
    }
    for (group, keys) in [
        (
            "colors",
            &[
                "bgCanvas",
                "textPrimary",
                "accent",
                "bgSidebar",
                "bgElevated",
                "bgCodeBlock",
                "textHeading",
                "textSecondary",
                "textMuted",
                "border",
                "codeInlineBg",
                "codeInlineText",
            ][..],
        ),
        (
            "syntax",
            &["keyword", "string", "comment", "number", "function", "type"][..],
        ),
    ] {
        for &key in keys {
            let value = &raw[group][key];
            if !matches!(key, "bgCanvas" | "textPrimary" | "accent")
                && (value.is_null() || value == "")
            {
                continue;
            }
            if !COLOR.is_match(text(value)) {
                return Err(format!("Invalid or missing color: {group}.{key}").into());
            }
            manifest[group][key] = json!(text(value));
        }
    }

    let bg = &raw["background"];
    if bg.is_object() {
        let kind = match text(&bg["type"]) {
            t @ ("grain" | "dots" | "grid" | "aurora" | "gradient-mesh" | "rain" | "snow"
            | "fireflies" | "stars" | "leaves" | "image" | "video") => t,
            _ => "none",
        };
        let media = matches!(kind, "image" | "video");
        let number =
            |key: &str, min, max, default| bg[key].as_f64().unwrap_or(default).clamp(min, max);
        let mut background = json!({
            "type": kind,
            "opacity": number("opacity", 0.04, 1., if media {0.32} else {0.28}),
            "veilOpacity": number("veilOpacity", 0.2, 0.98, if media {0.86} else {0.9}),
            "blur": number("blur", 0., 24., 0.),
            "speed": number("speed", 0.3, 2., 1.),
        });
        let pos = text(&bg["position"]);
        if matches!(
            pos,
            "center" | "top" | "bottom" | "top-left" | "top-right" | "bottom-left" | "bottom-right"
        ) {
            background["position"] = json!(pos);
        }
        if let Some(colors) = bg["colors"].as_array() {
            let safe: Vec<_> = colors
                .iter()
                .map(text)
                .filter(|s| COLOR.is_match(s))
                .take(4)
                .collect();
            background["colors"] = json!(safe);
        }
        let asset = text(&bg["asset"]).replace('\\', "/");
        if media || !asset.is_empty() {
            validate_asset(&asset, kind == "video")?;
            background["asset"] = json!(asset);
        }
        manifest["background"] = background;
    }
    Ok(manifest)
}

fn read_package(bytes: &[u8]) -> AssetResult<(Value, HashMap<String, Vec<u8>>)> {
    let mut files = HashMap::new();
    if !bytes.starts_with(b"PK\x03\x04") {
        return Ok((theme_manifest(bytes)?, files));
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    if zip.len() > 64 {
        return Err("Theme ZIP contains more than 64 entries".into());
    }
    let mut remaining = LIMIT;
    for i in 0..zip.len() {
        let entry = zip.by_index(i)?;
        let path = entry.name().replace('\\', "/");
        if entry.is_dir() || path.starts_with("__MACOSX/") || path.ends_with(".DS_Store") {
            continue;
        }
        relative_path(&path)?;
        let ext = extension(Path::new(&path));
        if !matches!(
            ext.as_str(),
            "json" | "txt" | "md" | "mp4" | "webm" | "folio-theme"
        ) && !THEME_IMAGES.contains(&ext.as_str())
        {
            return Err(format!("Unsupported file in theme ZIP: {path}").into());
        }
        let data = read_limited(entry, remaining.min(20 * MB))?;
        remaining -= data.len();
        if ext == "svg" {
            validate_svg(&data)?;
        }
        if files.insert(path, data).is_some() {
            return Err("Duplicate entry in theme ZIP".into());
        }
    }
    if let Some((folder, _)) = files.keys().next().and_then(|p| p.split_once('/')) {
        let prefix = format!("{folder}/");
        if files.keys().all(|p| p.starts_with(&prefix)) {
            files = files
                .into_iter()
                .map(|(path, data)| (path[prefix.len()..].into(), data))
                .collect();
        }
    }
    let data = files
        .get("theme.json")
        .or_else(|| {
            files
                .iter()
                .find(|(path, _)| {
                    path.ends_with(".folio-theme") || path.ends_with(".folio-theme.json")
                })
                .map(|(_, d)| d)
        })
        .ok_or("Theme ZIP requires theme.json")?;
    Ok((theme_manifest(data)?, files))
}

fn bundled_asset(theme: &Value) -> Option<&str> {
    theme["background"]["asset"]
        .as_str()
        .filter(|s| !s.starts_with("data:"))
}

fn load_theme(dir: &Path) -> AssetResult<Value> {
    let path = dir.join("theme.json");
    let mut theme = theme_manifest(&read_limited(File::open(&path)?, LIMIT)?)?;
    if dir.file_name().and_then(|s| s.to_str()) != theme["id"].as_str() {
        return Err("The theme directory does not match its id".into());
    }
    if let Some(rel) = bundled_asset(&theme) {
        let path = dir.join(rel);
        if !path.is_file() || !path.canonicalize()?.starts_with(dir.canonicalize()?) {
            return Err("Missing theme asset".into());
        }
        theme["resolvedAssetPath"] = json!(path);
    }
    let meta: Value = serde_json::from_reader(File::open(dir.join("meta.json"))?)?;
    theme["installedAt"] = json!(meta["installedAt"].as_u64().unwrap_or_default());
    Ok(theme)
}

fn list_installed(root: &Path) -> AssetResult<Vec<Value>> {
    let mut themes = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() && !entry.file_name().to_string_lossy().starts_with('.') {
            if let Ok(theme) = load_theme(&entry.path()) {
                themes.push(theme);
            }
        }
    }
    themes.sort_by_key(|t| std::cmp::Reverse(t["installedAt"].as_u64().unwrap_or_default()));
    Ok(themes)
}

fn store_theme(root: &Path, theme: &Value, data: Option<&[u8]>, installed: u64) -> AssetResult<()> {
    let id = text(&theme["id"]);
    let target = root.join(id);
    let stage = tempfile::Builder::new()
        .prefix(".theme-")
        .tempdir_in(root)?;
    let next = stage.path().join(id);
    fs::create_dir(&next)?;
    if let Some(rel) = bundled_asset(theme) {
        let asset = next.join(rel);
        let data = data.ok_or_else(|| format!("Missing bundled asset: {rel}"))?;
        fs::create_dir_all(asset.parent().ok_or("Invalid asset path")?)?;
        fs::write(asset, data)?;
    }
    fs::write(next.join("theme.json"), serde_json::to_vec(theme)?)?;
    fs::write(
        next.join("meta.json"),
        serde_json::to_vec(&json!({"installedAt": installed}))?,
    )?;
    load_theme(&next)?;
    let backup = stage.path().join(".previous");
    let replacing = target.exists();
    if replacing {
        fs::rename(&target, &backup)?;
    }
    if let Err(err) = fs::rename(&next, &target) {
        if replacing && fs::rename(&backup, &target).is_err() {
            let saved = stage.keep();
            return Err(format!("{err}. Previous theme retained at {}", saved.display()).into());
        }
        return Err(err.into());
    }
    Ok(())
}

fn seed_themes(root: &Path) -> AssetResult<()> {
    fs::create_dir_all(root)?;
    let marker = root.join(".starter-seeded-v1");
    if marker.exists() {
        return Ok(());
    }
    const THEMES: &[(&[u8], Option<&[u8]>)] = &[
        (
            include_bytes!("../../electron/starter-themes/sage-mist/theme.json"),
            None,
        ),
        (
            include_bytes!("../../electron/starter-themes/pure-white/theme.json"),
            None,
        ),
        (
            include_bytes!("../../electron/starter-themes/autumn-maple/theme.json"),
            Some(include_bytes!(
                "../../electron/starter-themes/autumn-maple/assets/autumn-branch.jpg"
            )),
        ),
        (
            include_bytes!("../../electron/starter-themes/maple-drift/theme.json"),
            Some(include_bytes!(
                "../../electron/starter-themes/maple-drift/assets/autumn-branch.jpg"
            )),
        ),
    ];
    for (index, &(raw, asset)) in THEMES.iter().enumerate() {
        let theme = theme_manifest(raw)?;
        if !root.join(text(&theme["id"])).exists() {
            store_theme(root, &theme, asset, 1_700_000_004_000 - index as u64 * 1000)?;
        }
    }
    fs::write(marker, now().as_millis().to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn list_themes(app: AppHandle) -> Result<Vec<Value>, String> {
    let store = app.state::<Store>();
    let _lock = store.theme_lock.lock().map_err(|e| e.to_string())?;
    list_installed(&store.themes).map_err(|e| e.to_string())
}

fn install(root: &Path, path: &Path) -> AssetResult<Value> {
    let bytes = read_limited(File::open(path)?, LIMIT)?;
    let (theme, files) = read_package(&bytes)?;
    let asset = bundled_asset(&theme).and_then(|name| files.get(name));
    store_theme(
        root,
        &theme,
        asset.map(Vec::as_slice),
        now().as_millis() as u64,
    )?;
    let themes = list_installed(root)?;
    let installed = themes
        .iter()
        .find(|t| t["id"] == theme["id"])
        .ok_or("Failed to load installed theme")?;
    Ok(json!({"ok": true, "theme": installed, "themes": themes}))
}

#[tauri::command]
pub async fn install_theme(app: AppHandle, file_path: PathBuf) -> Result<Value, String> {
    let store = app.state::<Store>();
    let _lock = store.theme_lock.lock().map_err(|e| e.to_string())?;
    install(&store.themes, &file_path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_theme(app: AppHandle, id: String) -> Result<Value, String> {
    if id.is_empty()
        || id.len() > 50
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err("Invalid theme id".into());
    }
    let store = app.state::<Store>();
    let _lock = store.theme_lock.lock().map_err(|e| e.to_string())?;
    let dir = store.themes.join(id);
    if dir.is_dir() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let themes = list_installed(&store.themes).map_err(|e| e.to_string())?;
    Ok(json!({"ok": true, "themes": themes}))
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    #[serde(default)]
    id: String,
    #[serde(default)]
    created_at: u64,
    title: String,
    kind: String,
    html: String,
    plain_text: String,
    source_file_path: Option<String>,
    source_file_name: String,
    source_dir_path: Option<String>,
    source_heading: Option<String>,
    source_line: Option<u32>,
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", default)]
struct Bounds {
    x: Option<i32>,
    y: Option<i32>,
    width: u32,
    height: u32,
    expanded_height: u32,
    collapsed: bool,
    always_on_top: bool,
    opacity: f64,
}

impl Default for Bounds {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            width: 390,
            height: 430,
            expanded_height: 430,
            collapsed: false,
            always_on_top: true,
            opacity: 1.,
        }
    }
}

#[derive(Default, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Board {
    items: Vec<Excerpt>,
    active_id: Option<String>,
    bounds: Bounds,
    #[serde(skip_deserializing)]
    visible: bool,
    #[serde(skip)]
    appearance: Value,
}

impl Board {
    fn normalize(&mut self) {
        self.items.truncate(20);
        if !self
            .items
            .iter()
            .any(|item| Some(&item.id) == self.active_id.as_ref())
        {
            self.active_id = self.items.first().map(|x| x.id.clone());
        }
    }

    fn add(&mut self, mut incoming: Excerpt) {
        let key = |item: &Excerpt| {
            item.source_file_path
                .as_deref()
                .unwrap_or_default()
                .replace('\\', "/")
                .to_lowercase()
        };
        let path = key(&incoming);
        let existing = self.items.iter().position(|item| {
            item.kind == incoming.kind
                && key(item) == path
                && (item.plain_text == incoming.plain_text
                    || (!path.is_empty()
                        && incoming.source_line.is_some()
                        && incoming.source_line == item.source_line))
        });
        let timestamp = now();
        incoming.created_at = timestamp.as_millis() as u64;
        incoming.id = match existing {
            Some(i) => self.items.remove(i).id,
            None => format!("pin-{}", timestamp.as_nanos()),
        };
        self.active_id = Some(incoming.id.clone());
        self.items.insert(0, incoming);
        self.normalize();
        self.bounds.collapsed = false;
        self.visible = true;
    }
}

struct Store {
    themes: PathBuf,
    theme_lock: Mutex<()>,
    pins: PathBuf,
    board: Mutex<Board>,
    bounds_pending: AtomicBool,
}

impl Store {
    fn save(&self, board: &Board) -> AssetResult<()> {
        atomic_write(&self.pins, &serde_json::to_vec(board)?)?;
        Ok(())
    }
}

pub fn setup(app: &tauri::App) -> Result<(), Box<dyn Error>> {
    let root = app.path().app_data_dir()?;
    let themes = root.join("themes");
    if let Err(e) = seed_themes(&themes) {
        eprintln!("Could not install starter themes: {e}");
    }
    let pins = root.join("folio-pins.json");
    let mut board: Board = fs::read(&pins)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default();
    board.normalize();
    app.manage(Store {
        themes,
        theme_lock: Mutex::new(()),
        pins,
        board: Mutex::new(board),
        bounds_pending: AtomicBool::new(false),
    });
    if let Some(main) = app.get_webview_window("main") {
        let handle = app.handle().clone();
        main.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                if let Err(e) = remember_bounds(&handle) {
                    eprintln!("Could not save pin window bounds: {e}");
                }
            }
        });
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn set_opacity(window: &WebviewWindow, opacity: f64) -> AssetResult<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA,
        WS_EX_LAYERED,
    };
    let handle = window.hwnd()?.0 as windows_sys::Win32::Foundation::HWND;
    // Only the app-owned pin window receives the layered style and alpha channel.
    unsafe {
        let style = GetWindowLongPtrW(handle, GWL_EXSTYLE);
        if style & WS_EX_LAYERED as isize == 0 {
            if opacity >= 1. {
                return Ok(());
            }
            SetWindowLongPtrW(handle, GWL_EXSTYLE, style | WS_EX_LAYERED as isize);
        }
        if SetLayeredWindowAttributes(handle, 0, (opacity * 255.).round() as u8, LWA_ALPHA) == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    Ok(())
}

fn remember_bounds(app: &AppHandle) -> AssetResult<()> {
    let store = app.state::<Store>();
    // Window events run on the UI thread. A command may hold this lock while awaiting that thread.
    let Ok(mut board) = store.board.try_lock() else {
        return Ok(());
    };
    let Some(window) = app.get_webview_window("pin") else {
        return Ok(());
    };
    if window.is_minimized()? || !window.is_visible()? {
        return Ok(());
    }
    let pos = window.outer_position()?;
    let size = window
        .inner_size()?
        .to_logical::<u32>(window.scale_factor()?);
    let bounds = &mut board.bounds;
    bounds.x = Some(pos.x);
    bounds.y = Some(pos.y);
    bounds.width = size.width;
    bounds.height = size.height;
    if !bounds.collapsed {
        bounds.expanded_height = size.height.max(220);
    }
    store.save(&board)
}

fn pin_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window("pin") {
        return Ok(window);
    }
    let window =
        WebviewWindowBuilder::new(app, "pin", WebviewUrl::App("index.html?window=pin".into()))
            .title("Folio")
            .decorations(false)
            .maximizable(false)
            .visible(false)
            .focused(false)
            .inner_size(390., 430.)
            .build()?;
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } if handle.get_webview_window("main").is_some() => {
            api.prevent_close();
            dispatch_pin(&handle, PinAction::Hide);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let store = handle.state::<Store>();
            if !store.bounds_pending.swap(true, Ordering::Relaxed) {
                let app = handle.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    std::thread::sleep(Duration::from_millis(180));
                    app.state::<Store>()
                        .bounds_pending
                        .store(false, Ordering::Relaxed);
                    if let Err(e) = remember_bounds(&app) {
                        eprintln!("Could not save pin window bounds: {e}");
                    }
                });
            }
        }
        _ => {}
    });
    Ok(window)
}

fn show_pin(app: &AppHandle, bounds: &mut Bounds) -> AssetResult<()> {
    let window = pin_window(app)?;
    bounds.width = bounds.width.clamp(280, 760);
    bounds.expanded_height = bounds.expanded_height.clamp(220, 920);
    bounds.height = if bounds.collapsed {
        42
    } else {
        bounds.expanded_height
    };
    bounds.opacity = bounds.opacity.clamp(0.45, 1.);
    let monitors = window.available_monitors()?;
    let primary = window.primary_monitor()?;
    let target = monitors.iter().find(|monitor| {
        let origin = monitor.position();
        let size = monitor.size();
        let (Some(x), Some(y)) = (bounds.x, bounds.y) else {
            return false;
        };
        x >= origin.x
            && x < origin.x + size.width as i32
            && y >= origin.y
            && y < origin.y + size.height as i32
    });
    if let Some(monitor) = target.or(primary.as_ref()) {
        let origin = monitor.work_area().position;
        let size = monitor.work_area().size;
        let scale = monitor.scale_factor();
        let max_x = origin.x + (size.width as i32 - (bounds.width as f64 * scale) as i32).max(0);
        let max_y = origin.y + (size.height as i32 - (bounds.height as f64 * scale) as i32).max(0);
        let (x, y) = match (target, bounds.x, bounds.y) {
            (Some(_), Some(x), Some(y)) => (x, y),
            _ => (max_x - 28, origin.y + 56),
        };
        window.set_position(PhysicalPosition::new(
            x.clamp(origin.x, max_x),
            y.clamp(origin.y, max_y),
        ))?;
    }
    window.set_resizable(!bounds.collapsed)?;
    window.set_min_size(Some(LogicalSize::new(
        280.,
        if bounds.collapsed { 42. } else { 220. },
    )))?;
    window.set_size(LogicalSize::new(bounds.width, bounds.height))?;
    window.set_always_on_top(bounds.always_on_top)?;
    #[cfg(target_os = "windows")]
    set_opacity(&window, bounds.opacity)?;
    if window.is_minimized()? {
        window.unminimize()?;
    }
    if !window.is_visible()? {
        window.show()?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "type", content = "payload", rename_all = "camelCase")]
pub enum PinAction {
    Get,
    Add(Excerpt),
    Remove(String),
    Clear,
    Select(String),
    AlwaysOnTop(bool),
    Opacity(f64),
    Hovering(bool),
    ToggleCollapse,
    Show,
    Hide,
    Toggle,
    SyncAppearance(Value),
    GetAppearance,
    Jump(Value),
}

fn update_pin(app: &AppHandle, action: PinAction) -> AssetResult<Value> {
    let store = app.state::<Store>();
    let mut board = store.board.lock().map_err(|e| e.to_string())?;
    let was_visible = board.visible;
    let was_collapsed = board.bounds.collapsed;
    match action {
        PinAction::GetAppearance => return Ok(board.appearance.clone()),
        PinAction::SyncAppearance(appearance) => {
            if let Some(window) = app.get_webview_window("pin") {
                window.emit("pin-appearance", &appearance)?;
            }
            board.appearance = appearance;
            return Ok(Value::Null);
        }
        PinAction::Jump(target) => {
            let Some(main) = app.get_webview_window("main") else {
                return Ok(json!(false));
            };
            main.unminimize()?;
            main.show()?;
            main.set_focus()?;
            main.emit("pin-jump", target)?;
            return Ok(json!(true));
        }
        PinAction::Get => return Ok(serde_json::to_value(&*board)?),
        PinAction::Hovering(hovering) => {
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("pin") {
                set_opacity(&window, if hovering { 1. } else { board.bounds.opacity })?;
            }
            return Ok(Value::Null);
        }
        PinAction::Add(excerpt) => board.add(excerpt),
        PinAction::Remove(id) => {
            board.items.retain(|item| item.id != id);
            board.normalize();
            if board.items.is_empty() {
                board.visible = false;
            }
        }
        PinAction::Clear => {
            board.items.clear();
            board.active_id = None;
            board.visible = false;
        }
        PinAction::Select(id) => {
            if board.items.iter().any(|item| item.id == id) {
                board.active_id = Some(id);
                board.bounds.collapsed = false;
            }
        }
        PinAction::AlwaysOnTop(flag) => {
            if let Some(window) = app.get_webview_window("pin") {
                window.set_always_on_top(flag)?;
            }
            board.bounds.always_on_top = flag;
        }
        PinAction::Opacity(opacity) => {
            board.bounds.opacity = opacity.clamp(0.45, 1.);
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("pin") {
                set_opacity(&window, board.bounds.opacity)?;
            }
        }
        PinAction::ToggleCollapse => board.bounds.collapsed = !board.bounds.collapsed,
        PinAction::Show => board.visible = true,
        PinAction::Hide => board.visible = false,
        PinAction::Toggle => board.visible = !board.visible,
    }

    if board.visible && (!was_visible || was_collapsed != board.bounds.collapsed) {
        show_pin(app, &mut board.bounds)?;
    } else if !board.visible && was_visible {
        if let Some(window) = app.get_webview_window("pin") {
            window.hide()?;
        }
    }
    store.save(&board)?;
    app.emit("pin-state", &*board)?;
    Ok(serde_json::to_value(&*board)?)
}

#[tauri::command]
pub async fn pin_board(app: AppHandle, action: PinAction) -> Result<Value, String> {
    update_pin(&app, action).map_err(|e| e.to_string())
}

fn dispatch_pin(app: &AppHandle, action: PinAction) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = update_pin(&app, action) {
            eprintln!("Could not update the pin window: {e}");
        }
    });
}

pub fn toggle_pin(app: &AppHandle) {
    dispatch_pin(app, PinAction::Toggle);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starter_themes_are_seeded_once() -> AssetResult<()> {
        let dir = tempfile::tempdir()?;
        seed_themes(dir.path())?;
        let themes = list_installed(dir.path())?;
        assert_eq!(themes.len(), 4);
        assert_eq!(themes[0]["id"], "sage-mist");
        assert!(Path::new(text(&themes[3]["resolvedAssetPath"])).is_file());
        fs::remove_dir_all(dir.path().join("sage-mist"))?;
        seed_themes(dir.path())?;
        assert_eq!(list_installed(dir.path())?.len(), 3);
        Ok(())
    }

    #[test]
    fn theme_archive_installs_only_valid_bundled_assets() -> AssetResult<()> {
        let dir = tempfile::tempdir()?;
        let source = dir.path().join("paper.folio-theme.zip");
        let mut manifest = json!({
            "name":"Paper", "mode":"light",
            "colors":{"bgCanvas":"#fff", "textPrimary":"rgb(42, 40, 35)", "accent":"hsl(0, 30%, 20%)"},
            "background":{"type":"image", "asset":"assets/paper.png"}
        });
        let mut zip = zip::ZipWriter::new(File::create(&source)?);
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("paper/theme.json", options)?;
        zip.write_all(&serde_json::to_vec(&manifest)?)?;
        zip.start_file("paper/assets/paper.png", options)?;
        zip.write_all(include_bytes!("../../build/icon.png"))?;
        zip.finish()?;
        let installed = install(dir.path(), &source)?;
        let path = Path::new(text(&installed["theme"]["resolvedAssetPath"]));
        assert_eq!(fs::read(path)?, include_bytes!("../../build/icon.png"));
        fs::write(&source, serde_json::to_vec(&manifest)?)?;
        assert!(install(dir.path(), &source).is_err());
        assert!(path.is_file());
        manifest["background"]["asset"] = json!("../paper.png");
        assert!(theme_manifest(&serde_json::to_vec(&manifest)?).is_err());
        manifest["background"] = Value::Null;
        manifest["colors"]["accent"] = json!("url(example)");
        assert!(theme_manifest(&serde_json::to_vec(&manifest)?).is_err());
        Ok(())
    }

    #[test]
    fn clipboard_images_are_unique_and_local_assets_are_reused() -> AssetResult<()> {
        let dir = tempfile::tempdir()?;
        let doc = dir.path().join("数学 笔记.md");
        fs::write(&doc, "# 公式")?;
        let image = json!({
            "documentPath": doc, "fileName":"图 1.png", "mimeType":"image/png",
            "dataBase64": BASE64.encode(include_bytes!("../../build/icon.png"))
        });
        let first = save_image(serde_json::from_value(image.clone())?)?;
        let second = save_image(serde_json::from_value(image)?)?;
        assert_eq!(first["relativePath"], "./assets/数学 笔记/图 1.png");
        assert_eq!(second["fileName"], "图 1-1.png");
        let reused = save_image(serde_json::from_value(json!({
            "documentPath":doc, "sourcePath": first["absolutePath"]
        }))?)?;
        assert_eq!(reused["reused"], true);
        assert_eq!(reused["absolutePath"], first["absolutePath"]);
        assert!(save_image(serde_json::from_value(json!({
            "documentPath":doc, "sourcePath":doc
        }))?)
        .is_err());
        Ok(())
    }

    #[test]
    fn pin_board_reuses_source_lines_and_restores_hidden() -> AssetResult<()> {
        let mut board = Board::default();
        let incoming = json!({
            "type":"add", "payload":{
                "title":"Excerpt", "kind":"code", "html":"<code>x</code>", "plainText":"x",
                "sourceFilePath":"C:/test.md", "sourceFileName":"test.md", "sourceLine":7,
            }
        });
        let PinAction::Add(mut item) = serde_json::from_value(incoming)? else {
            panic!()
        };
        board.add(item.clone());
        let id = board.active_id.clone();
        item.source_file_path = Some("c:\\test.md".into());
        item.plain_text = "y".into();
        board.add(item.clone());
        assert_eq!(board.items.len(), 1);
        assert_eq!(board.active_id, id);
        for i in 8..35 {
            item.source_line = Some(i);
            item.plain_text = i.to_string();
            board.add(item.clone());
        }
        assert_eq!(board.items.len(), 20);
        assert!(board.visible);
        let restored: Board = serde_json::from_slice(&serde_json::to_vec(&board)?)?;
        assert!(!restored.visible);
        assert_eq!(restored.active_id, board.active_id);
        Ok(())
    }
}
