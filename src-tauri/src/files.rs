use encoding_rs::{GB18030, UTF_16BE, UTF_16LE};
use serde_json::{json, Value};
use std::{
    borrow::Cow,
    fs::{self, File},
    io::{self, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

const DOCUMENTS: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx", "txt"];
const OTHER_TEXT: &[&str] = &[
    "json", "yaml", "yml", "toml", "xml", "csv", "log", "ini", "conf",
];
const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "dist",
    "build",
    "out",
    "__pycache__",
    "release",
];

fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}

fn file_name(path: &Path) -> Cow<'_, str> {
    path.file_name().unwrap_or_default().to_string_lossy()
}

fn document_path(raw: &str) -> io::Result<&Path> {
    let path = Path::new(raw);
    let ext = extension(path);
    if (!DOCUMENTS.contains(&ext.as_str()) && !OTHER_TEXT.contains(&ext.as_str()))
        || file_name(path).contains(':')
    {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "Unsupported text document",
        ));
    }
    Ok(path)
}

fn failure(error: io::Error) -> Value {
    json!({ "ok": false, "error": error.to_string() })
}

fn modified_ms(meta: &fs::Metadata) -> io::Result<f64> {
    Ok(meta
        .modified()?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0)
}

fn decode(bytes: &[u8]) -> (Cow<'_, str>, &'static str, bool) {
    if let Some(body) = bytes.strip_prefix(&[0xff, 0xfe]) {
        return (
            UTF_16LE.decode_without_bom_handling(body).0,
            "utf-16le",
            true,
        );
    }
    if let Some(body) = bytes.strip_prefix(&[0xfe, 0xff]) {
        return (
            UTF_16BE.decode_without_bom_handling(body).0,
            "utf-16be",
            true,
        );
    }
    let bom = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]);
    if let Ok(text) = std::str::from_utf8(bom.unwrap_or(bytes)) {
        return (Cow::Borrowed(text), "utf-8", bom.is_some());
    }
    let (text, invalid) = GB18030.decode_without_bom_handling(bytes);
    (text, if invalid { "unknown" } else { "gb18030" }, false)
}

struct Snapshot {
    bytes: Vec<u8>,
    content: String,
    encoding: &'static str,
    line_ending: &'static str,
    has_bom: bool,
    mtime_ms: f64,
    size: u64,
}

impl Snapshot {
    fn read(path: &Path) -> io::Result<Self> {
        let mut file = File::open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let meta = file.metadata()?;
        let (text, encoding, has_bom) = decode(&bytes);
        let line_ending = if text.contains("\r\n") { "\r\n" } else { "\n" };
        Ok(Self {
            content: text.replace("\r\n", "\n"),
            bytes,
            encoding,
            line_ending,
            has_bom,
            mtime_ms: modified_ms(&meta)?,
            size: meta.len(),
        })
    }

    fn conflict(&self, encoding_changed: bool) -> Value {
        let mut result = json!({
            "ok": false, "diskContent": self.content, "diskEncoding": self.encoding,
            "diskLineEnding": self.line_ending, "diskHasBom": self.has_bom,
            "diskMtimeMs": self.mtime_ms
        });
        result[if encoding_changed {
            "encodingChanged"
        } else {
            "conflict"
        }] = Value::Bool(true);
        result
    }

    fn format_changed(&self, eol: &Value, bom: &Value) -> bool {
        (self.content.contains('\n') && eol.as_str().is_some_and(|s| s != self.line_ending))
            || bom.as_bool().is_some_and(|b| b != self.has_bom)
    }

    fn encoding_changed(&self, options: &Value) -> bool {
        self.encoding != "utf-8"
            && options["expectedEncoding"]
                .as_str()
                .is_some_and(|s| s != self.encoding)
    }

    fn check(&self, content: &str, options: &Value) -> Option<Value> {
        if options["force"] == true {
            if let Some(confirmed) = options["confirmedDiskContent"].as_str() {
                let changed = confirmed.replace("\r\n", "\n") != self.content
                    || options["confirmedDiskEncoding"]
                        .as_str()
                        .is_some_and(|s| s != self.encoding)
                    || self.format_changed(
                        &options["confirmedDiskLineEnding"],
                        &options["confirmedDiskHasBom"],
                    );
                return changed.then(|| self.conflict(false));
            }
        }
        if self.encoding_changed(options) {
            return Some(self.conflict(true));
        }
        let changed = match options["expectedSavedContent"].as_str() {
            Some(expected) => expected.replace("\r\n", "\n") != self.content,
            None => options["expectedMtimeMs"]
                .as_f64()
                .is_some_and(|t| t != self.mtime_ms),
        };
        let format_changed =
            self.format_changed(&options["expectedLineEnding"], &options["expectedHasBom"]);
        (format_changed || (changed && content != self.content)).then(|| self.conflict(false))
    }
}

pub fn read_file(file_path: &str) -> Value {
    document_path(file_path)
        .and_then(|path| {
            let doc = Snapshot::read(path)?;
            Ok(json!({
                "ok": true, "filePath": file_path, "name": file_name(path), "dir": path.parent(),
                "content": doc.content, "encoding": doc.encoding, "lineEnding": doc.line_ending,
                "hasBom": doc.has_bom, "mtimeMs": doc.mtime_ms, "size": doc.size
            }))
        })
        .unwrap_or_else(failure)
}

fn stage(target: &Path, data: &[u8]) -> io::Result<NamedTempFile> {
    let mut tmp = NamedTempFile::new_in(target.parent().unwrap_or_else(|| Path::new(".")))?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    Ok(tmp)
}

fn publish(target: &Path, tmp: NamedTempFile, create_only: bool) -> io::Result<File> {
    if create_only {
        tmp.persist_noclobber(target)
    } else {
        tmp.persist(target)
    }
    .map_err(|e| e.error)
}

pub(crate) fn atomic_write(target: &Path, data: &[u8]) -> io::Result<()> {
    publish(target, stage(target, data)?, false).map(drop)
}

// Hold the original inode through the final check and replacement. Volumes
// without hard links still get the byte check and same-directory atomic rename.
fn recovery_link(path: &Path) -> io::Result<Option<NamedTempFile<()>>> {
    let link = tempfile::Builder::new()
        .prefix("Folio-Recovered-")
        .suffix(&format!(".{}", extension(path)))
        .make_in(path.parent().unwrap_or_else(|| Path::new(".")), |name| {
            fs::hard_link(path, name)
        });
    match link {
        Ok(link) => Ok(Some(link)),
        Err(e)
            if matches!(
                e.kind(),
                ErrorKind::Unsupported
                    | ErrorKind::PermissionDenied
                    | ErrorKind::InvalidInput
                    | ErrorKind::CrossesDevices
                    | ErrorKind::TooManyLinks
            ) || (cfg!(windows) && matches!(e.raw_os_error(), Some(1 | 50))) =>
        {
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

fn commit_document(
    path: &Path,
    tmp: NamedTempFile,
    expected: Option<Snapshot>,
    options: &Value,
) -> io::Result<Value> {
    let mut recovery = None;
    if let Some(disk) = &expected {
        recovery = recovery_link(path)?;
        let changed = fs::read(path)? != disk.bytes;
        let meta = fs::metadata(path)?;
        if changed || meta.len() != disk.size || modified_ms(&meta)? != disk.mtime_ms {
            let latest = Snapshot::read(path)?;
            return Ok(
                latest.conflict(options["force"] != true && latest.encoding_changed(options))
            );
        }
    }

    let file = match publish(path, tmp, expected.is_none()) {
        Err(e) if expected.is_none() && e.kind() == ErrorKind::AlreadyExists => {
            return Ok(Snapshot::read(path)?.conflict(false));
        }
        other => other?,
    };
    let mut result = json!({ "ok": true, "filePath": path });
    if let (Some(mut link), Some(disk)) = (recovery, expected) {
        // Retain any in-place edit that landed after validation, or an unreadable copy.
        if !fs::read(link.path()).is_ok_and(|bytes| bytes == disk.bytes) {
            link.disable_cleanup(true);
            result["recoveryPath"] = json!(link.path());
        }
    }
    result["mtimeMs"] = json!(modified_ms(&file.metadata()?)?);
    Ok(result)
}

pub fn write_file(file_path: &str, content: &str, options: &Value) -> Value {
    document_path(file_path)
        .and_then(|path| {
            let normalized = content.replace("\r\n", "\n");
            let expected = if options["expectedExists"] == false {
                None
            } else {
                match Snapshot::read(path) {
                    Ok(disk) => {
                        if let Some(problem) = disk.check(&normalized, options) {
                            return Ok(problem);
                        }
                        Some(disk)
                    }
                    Err(e)
                        if e.kind() == ErrorKind::NotFound && options["expectedExists"] != true =>
                    {
                        None
                    }
                    Err(e) => return Err(e),
                }
            };
            let mut output = if options["lineEnding"] == "\r\n" {
                normalized.replace('\n', "\r\n")
            } else {
                normalized
            };
            if options["hasBom"] == true {
                output.insert(0, '\u{feff}');
            }
            commit_document(path, stage(path, output.as_bytes())?, expected, options)
        })
        .unwrap_or_else(|e| {
            if e.kind() == ErrorKind::NotFound && options["expectedExists"] == true {
                json!({ "ok": false, "missingOnDisk": true })
            } else {
                failure(e)
            }
        })
}

pub fn create_file_in_folder(
    folder_path: &str,
    file_name: &str,
    initial_content: Option<&str>,
) -> Value {
    let name = file_name.trim();
    if matches!(name, "" | "." | "..") || name.contains(['/', '\\', ':']) {
        return failure(io::Error::new(ErrorKind::InvalidInput, "Invalid file name"));
    }
    let name = if name.to_ascii_lowercase().ends_with(".md") {
        name.to_owned()
    } else {
        format!("{name}.md")
    };
    let path = Path::new(folder_path).join(&name);
    let content = initial_content
        .map(str::to_owned)
        .unwrap_or_else(|| format!("# {}\n\n", &name[..name.len() - 3]));
    stage(&path, content.as_bytes())
        .and_then(|tmp| publish(&path, tmp, true))
        .map(|_| json!({ "ok": true, "filePath": path, "name": name, "content": content }))
        .unwrap_or_else(failure)
}

pub fn stat_path(target_path: &str) -> Value {
    let path = Path::new(target_path);
    let ext = extension(path);
    fs::metadata(path)
        .map(|meta| {
            json!({
                "ok": true, "isDirectory": meta.is_dir(), "isFile": meta.is_file(),
                "ext": if ext.is_empty() { ext } else { format!(".{ext}") }
            })
        })
        .unwrap_or_else(failure)
}

struct Entry {
    path: PathBuf,
    name: String,
    folder: bool,
}

impl Entry {
    fn node(&self) -> Value {
        if self.folder {
            json!({ "name": self.name, "path": self.path, "type": "folder", "loaded": false })
        } else {
            json!({ "name": self.name, "path": self.path, "type": "file", "ext": format!(".{}", extension(&self.path)) })
        }
    }
}

fn list(dir: &Path) -> io::Result<(Vec<Entry>, usize)> {
    list_until(dir, || false)
}

fn list_until(dir: &Path, stop: impl Fn() -> bool) -> io::Result<(Vec<Entry>, usize)> {
    let mut entries = Vec::new();
    let mut scanned = 0;
    for item in fs::read_dir(dir)? {
        // Avoid enumerating an entire wide directory for an obsolete search.
        if scanned % 64 == 0 && stop() {
            return Err(ErrorKind::Interrupted.into());
        }
        let item = item?;
        scanned += 1;
        let kind = item.file_type()?;
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        let folder = kind.is_dir();
        if folder {
            if name.starts_with('.') || IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }
        } else if !kind.is_file() || !DOCUMENTS.contains(&extension(&path).as_str()) {
            continue;
        }
        entries.push(Entry { path, name, folder });
    }
    entries.sort_by_cached_key(|item| (!item.folder, item.name.to_lowercase()));
    Ok((entries, scanned))
}

struct Scan {
    started: Instant,
    entries: usize,
    dirs: usize,
}

impl Scan {
    fn over_budget(&self) -> bool {
        self.entries > 2000 || self.dirs > 180 || self.started.elapsed() > Duration::from_millis(90)
    }

    fn visit(&mut self, nodes: &[Entry], depth: usize) -> Option<Vec<Value>> {
        if depth > 12 || self.over_budget() {
            return None;
        }
        let mut tree = Vec::new();
        for entry in nodes {
            let mut node = entry.node();
            if entry.folder {
                self.dirs += 1;
                if self.over_budget() {
                    return None;
                }
                let (children, count) = match list(&entry.path) {
                    Ok(result) => result,
                    Err(error) => {
                        // Keep the path retryable. A failed read is not an empty directory.
                        node["error"] = Value::String(error.to_string());
                        tree.push(node);
                        continue;
                    }
                };
                self.entries += count;
                let branch = self.visit(&children, depth + 1)?;
                if branch.is_empty() {
                    continue;
                }
                node["loaded"] = Value::Bool(true);
                node["children"] = Value::Array(branch);
            }
            tree.push(node);
        }
        Some(tree)
    }
}

pub fn read_folder_tree(folder_path: &str) -> Value {
    let path = Path::new(folder_path);
    let started = Instant::now();
    list(path)
        .map(|(root, entries)| {
            let mut scan = Scan {
                started,
                entries,
                dirs: 1,
            };
            let tree = scan.visit(&root, 0);
            let large = tree.is_none();
            let tree = tree.unwrap_or_else(|| root.iter().map(Entry::node).collect());
            json!({
                "ok": true, "name": file_name(path), "folderPath": folder_path,
                "tree": tree, "isLargeWorkspace": large
            })
        })
        .unwrap_or_else(failure)
}

pub fn read_folder_children(dir_path: &str) -> Value {
    list(Path::new(dir_path))
        .map(|(entries, _)| {
            let children: Vec<_> = entries.iter().map(Entry::node).collect();
            json!({ "ok": true, "dirPath": dir_path, "children": children })
        })
        .unwrap_or_else(failure)
}

fn snippet(line: &str, line_idx: usize, hit: regex::Match<'_>) -> Value {
    let before = line[..hit.start()].trim_start().replace('\t', "  ");
    let text = line.trim().replace('\t', "  ");
    let hit_len = hit.as_str().replace('\t', "  ").encode_utf16().count();
    let offset = before.chars().count();
    let len = text.chars().count();
    let start = offset.saturating_sub(28).min(len.saturating_sub(96));
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if start + 96 < len { "…" } else { "" };
    let body: String = text.chars().skip(start).take(96).collect();
    let before_hit: String = body.chars().take(offset - start).collect();
    // JS slices strings in UTF-16 code units, including surrogate pairs.
    let lead = before_hit.encode_utf16().count();
    json!({
        "line": line_idx, "snippet": format!("{prefix}{body}{suffix}"),
        "matchStart": prefix.encode_utf16().count() + lead,
        "matchLength": hit_len.min(body.encode_utf16().count() - lead)
    })
}

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchMode {
    #[default]
    Content,
    Filename,
}

pub fn search_folder(
    folder_path: &str,
    query: &str,
    mode: SearchMode,
    cancelled: &AtomicBool,
) -> Value {
    search_with_reader(folder_path, query, mode, cancelled, |path| fs::read(path))
}

fn search_with_reader(
    folder_path: &str,
    query: &str,
    mode: SearchMode,
    cancelled: &AtomicBool,
    mut read: impl FnMut(&Path) -> io::Result<Vec<u8>>,
) -> Value {
    let query = query.trim();
    let stopped = || cancelled.load(Ordering::Relaxed);
    let cancelled_result =
        || json!({ "ok": true, "cancelled": true, "query": query, "files": [], "totalMatches": 0 });
    if stopped() {
        return cancelled_result();
    }
    if query.is_empty() || folder_path.is_empty() {
        return json!({ "ok": true, "query": query, "files": [], "totalMatches": 0, "truncated": false });
    }
    let pattern = match regex::RegexBuilder::new(&regex::escape(query))
        .case_insensitive(true)
        .build()
    {
        Ok(pattern) => pattern,
        Err(e) => return failure(io::Error::new(ErrorKind::InvalidInput, e)),
    };
    let root = Path::new(folder_path);
    let started = Instant::now();
    let mut pending = vec![root.to_owned()];
    let mut visited = 0;
    let mut files = Vec::new();
    let mut total = 0;
    let mut truncated = false;
    let done = |count| count >= 120 || started.elapsed() > Duration::from_secs(3);
    while let Some(dir) = pending.pop() {
        if stopped() {
            return cancelled_result();
        }
        if visited >= 1500 || done(total) {
            truncated = true;
            break;
        }
        visited += 1;
        let listed = list_until(&dir, || stopped() || done(total));
        if stopped() {
            return cancelled_result();
        }
        if done(total) {
            truncated = true;
            break;
        }
        let entries = match listed {
            Ok((entries, _)) => entries,
            Err(e) if dir == root => return failure(e),
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        for item in entries {
            if stopped() {
                return cancelled_result();
            }
            if done(total) {
                truncated = true;
                break;
            }
            if item.folder {
                pending.push(item.path);
                continue;
            }
            let mut matches = Vec::new();
            if matches!(mode, SearchMode::Filename) {
                if !pattern.is_match(&item.name) {
                    continue;
                }
                total += 1;
            } else {
                if !fs::metadata(&item.path).is_ok_and(|meta| meta.len() <= 2 * 1024 * 1024) {
                    truncated = true;
                    continue;
                }
                if stopped() {
                    return cancelled_result();
                }
                let bytes = read(&item.path);
                if stopped() {
                    return cancelled_result();
                }
                let Ok(bytes) = bytes else {
                    truncated = true;
                    continue;
                };
                let (content, _, _) = decode(&bytes);
                for (idx, line) in content.lines().enumerate() {
                    if idx % 64 == 0 && stopped() {
                        return cancelled_result();
                    }
                    let Some(hit) = pattern.find(line) else {
                        continue;
                    };
                    if matches.len() >= 8 || total >= 120 {
                        truncated = true;
                        break;
                    }
                    matches.push(snippet(line, idx, hit));
                    total += 1;
                }
                if matches.is_empty() {
                    continue;
                }
            }
            let relative = item.path.strip_prefix(root).unwrap_or(&item.path);
            files.push(json!({
                "filePath": item.path, "fileName": item.name, "matches": matches,
                "relPath": relative.to_string_lossy().replace('\\', "/"),
            }));
        }
    }
    if stopped() {
        return cancelled_result();
    }
    json!({ "ok": true, "query": query, "files": files, "totalMatches": total, "truncated": truncated })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodings_and_line_endings_round_trip() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("笔记.md");
        let name = path.to_str().unwrap();
        fs::write(&path, [0xd6, 0xd0, 0xce, 0xc4]).unwrap();
        let gbk = read_file(name);
        assert_eq!(gbk["encoding"], "gb18030");
        assert_eq!(gbk["content"], "中文");
        assert_eq!(
            write_file(name, "new", &json!({"expectedEncoding":"utf-8"}))["encodingChanged"],
            true
        );
        fs::write(&path, [0xfe, 0xff, 0x4e, 0x2d, 0, 13, 0, 10]).unwrap();
        let doc = read_file(name);
        assert_eq!(doc["encoding"], "utf-16be");
        assert_eq!(doc["content"], "中\n");
        assert_eq!(doc["lineEnding"], "\r\n");
        assert_eq!(doc["hasBom"], true);
        let convert =
            json!({ "expectedSavedContent": "中\n", "hasBom": true, "lineEnding": "\r\n" });
        assert_eq!(write_file(name, "中文\n", &convert)["ok"], true);
        assert_eq!(fs::read(&path).unwrap(), "\u{feff}中文\r\n".as_bytes());
        assert_eq!(read_file(name)["encoding"], "utf-8");
        let binary = root.path().join("test.exe");
        assert_eq!(
            write_file(binary.to_str().unwrap(), "no", &Value::Null)["ok"],
            false
        );
        assert!(!binary.exists());
    }

    #[test]
    fn recreate_requires_absent_target_and_rechecks_conflicts() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        let path = root.path().join("note.md");
        let name = path.to_str().unwrap();
        let expected = json!({ "expectedExists": true, "expectedSavedContent": "original" });
        assert_eq!(write_file(name, "draft", &expected)["missingOnDisk"], true);
        let create = json!({ "expectedExists": false });
        assert_eq!(
            create_file_in_folder(dir, "note", Some("restored"))["ok"],
            true
        );
        assert_eq!(create_file_in_folder(dir, "note", None)["ok"], false);
        assert_eq!(
            create_file_in_folder(dir, "../escape.md", None)["ok"],
            false
        );
        let conflict = write_file(name, "draft", &create);
        assert_eq!(conflict["conflict"], true);
        assert_eq!(conflict["diskContent"], "restored");
        assert_eq!(conflict["diskEncoding"], "utf-8");
        assert!(conflict["diskMtimeMs"].is_number());
        assert_eq!(fs::read_to_string(&path).unwrap(), "restored");
        let mut overwrite =
            json!({ "force": true, "expectedExists": true, "confirmedDiskContent": "restored" });
        fs::write(&path, "changed again").unwrap();
        assert_eq!(write_file(name, "draft", &overwrite)["conflict"], true);
        overwrite["confirmedDiskContent"] = json!("changed again");
        assert_eq!(write_file(name, "draft", &overwrite)["ok"], true);
        fs::remove_file(&path).unwrap();
        assert_eq!(write_file(name, "draft", &create)["ok"], true);
        assert_eq!(fs::read_to_string(&path).unwrap(), "draft");
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
    }

    #[test]
    fn format_only_changes_require_confirmation() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("note.md");
        let name = path.to_str().unwrap();
        fs::write(&path, "\u{feff}original\r\n").unwrap();
        let expected = json!({ "expectedSavedContent": "original\n", "expectedHasBom": false });
        let changed = write_file(name, "draft", &expected);
        assert_eq!(changed["conflict"], true);
        assert_eq!(changed["diskHasBom"], true);
        assert_eq!(changed["diskLineEnding"], "\r\n");
        let mut overwrite = json!({
            "force": true, "confirmedDiskContent": "original\n", "confirmedDiskLineEnding": "\n"
        });
        assert_eq!(write_file(name, "draft", &overwrite)["conflict"], true);
        overwrite["confirmedDiskLineEnding"] = json!("\r\n");
        overwrite["confirmedDiskHasBom"] = json!(false);
        assert_eq!(write_file(name, "draft", &overwrite)["conflict"], true);
        assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}original\r\n");
    }

    #[test]
    fn staged_saves_do_not_replace_later_external_edits() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("note.md");
        let confirmed = json!({ "force": true, "confirmedDiskContent": "original" });
        for options in [Value::Null, confirmed] {
            fs::write(&path, "original").unwrap();
            let disk = Snapshot::read(&path).unwrap();
            assert!(disk.check("draft", &options).is_none());
            let draft = stage(&path, b"draft").unwrap();
            fs::write(&path, "external").unwrap();
            let result = commit_document(&path, draft, Some(disk), &options).unwrap();
            assert_eq!(result["conflict"], true);
            assert_eq!(result["diskContent"], "external");
            assert_eq!(fs::read_to_string(&path).unwrap(), "external");
            assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
        }

        let disk = Snapshot::read(&path).unwrap();
        let draft = stage(&path, b"draft").unwrap();
        atomic_write(&path, "\u{feff}external\r\n".as_bytes()).unwrap();
        let conflict = commit_document(&path, draft, Some(disk), &Value::Null).unwrap();
        assert_eq!(conflict["conflict"], true);
        assert_eq!(conflict["diskHasBom"], true);
        assert_eq!(conflict["diskLineEnding"], "\r\n");
        assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}external\r\n");

        let disk = Snapshot::read(&path).unwrap();
        let draft = stage(&path, b"draft").unwrap();
        fs::remove_file(&path).unwrap();
        let missing = commit_document(&path, draft, Some(disk), &Value::Null).unwrap_err();
        assert_eq!(missing.kind(), ErrorKind::NotFound);
        assert!(!path.exists());

        let draft = stage(&path, b"draft").unwrap();
        fs::write(&path, "appeared").unwrap();
        let conflict = commit_document(&path, draft, None, &Value::Null).unwrap();
        assert_eq!(conflict["conflict"], true);
        assert_eq!(fs::read_to_string(&path).unwrap(), "appeared");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn vanished_directory_remains_retryable_without_hiding_siblings() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        assert_eq!(read_folder_tree(dir)["tree"], json!([]));
        let gone = root.path().join("gone");
        fs::create_dir(&gone).unwrap();
        fs::write(root.path().join("visible.md"), "ok").unwrap();
        let (entries, count) = list(root.path()).unwrap();
        fs::remove_dir(&gone).unwrap();

        let mut scan = Scan {
            started: Instant::now(),
            entries: count,
            dirs: 1,
        };
        let tree = scan.visit(&entries, 0).unwrap();
        assert_eq!(tree.len(), 2);
        assert_eq!(tree[0]["name"], "gone");
        assert_eq!(tree[0]["loaded"], false);
        assert!(tree[0]["error"].is_string());
        assert!(tree[0].get("children").is_none());
        assert_eq!(tree[1]["name"], "visible.md");

        let path = gone.to_str().unwrap();
        assert_eq!(read_folder_tree(path)["ok"], false);
        assert_eq!(read_folder_children(path)["ok"], false);
        fs::create_dir(&gone).unwrap();
        fs::write(gone.join("restored.md"), "ok").unwrap();
        assert_eq!(
            read_folder_children(path)["children"][0]["name"],
            "restored.md"
        );
    }

    #[test]
    fn filename_search_is_recursive_literal_and_never_reads_content() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        for folder in ["A", "B", ".private", "node_modules"] {
            let path = root.path().join(folder);
            fs::create_dir(&path).unwrap();
            fs::write(path.join("[笔记].MD"), "other").unwrap();
            fs::write(path.join("[笔记].json"), "other").unwrap();
        }
        fs::write(root.path().join("body.md"), "[笔记].md").unwrap();
        let result = search_with_reader(
            dir,
            " [笔记].md ",
            SearchMode::Filename,
            &AtomicBool::new(false),
            |_| panic!("filename mode must not read file contents"),
        );
        assert_eq!(result["truncated"], false);
        assert_eq!(result["totalMatches"], 2);
        let mut paths = Vec::new();
        for file in result["files"].as_array().unwrap() {
            assert_eq!(file["matches"], json!([]));
            assert_eq!(file["fileName"], "[笔记].MD");
            paths.push(file["relPath"].as_str().unwrap());
        }
        paths.sort_unstable();
        assert_eq!(paths, ["A/[笔记].MD", "B/[笔记].MD"]);
    }

    #[test]
    fn filename_results_keep_limits_and_root_errors() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        for i in 0..121 {
            fs::write(root.path().join(format!("file-{i}.md")), "").unwrap();
        }
        let run = || search_folder(dir, "file-", SearchMode::Filename, &AtomicBool::new(false));
        let result = run();
        assert_eq!(result["truncated"], true);
        assert_eq!(result["totalMatches"], 120);
        fs::remove_dir_all(root.path()).unwrap();
        assert_eq!(run()["ok"], false);
    }

    #[test]
    fn cancellation_after_inflight_read_stops_further_io_and_discards_matches() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        for name in ["a.md", "b.md", "c.md"] {
            fs::write(root.path().join(name), "token").unwrap();
        }
        let cancelled = AtomicBool::new(false);
        let mut reads = 0;
        let result = search_with_reader(dir, "token", SearchMode::Content, &cancelled, |path| {
            reads += 1;
            if reads == 2 {
                cancelled.store(true, Ordering::Relaxed);
            }
            fs::read(path)
        });
        assert_eq!(reads, 2);
        assert_eq!(result["ok"], true);
        assert_eq!(result["cancelled"], true);
        assert_eq!(result["totalMatches"], 0);
        assert_eq!(result["files"], json!([]));
        for mode in [SearchMode::Content, SearchMode::Filename] {
            let result = search_with_reader(dir, "token", mode, &cancelled, |_| unreachable!());
            assert_eq!(result["cancelled"], true);
        }
    }

    #[test]
    fn deep_directories_and_partial_search_results() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().to_str().unwrap();
        let nested = root.path().join("x/".repeat(13));
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("note.md"), "中🎵\tToken\n".repeat(8)).unwrap();
        let tree = read_folder_tree(dir);
        assert_eq!(tree["isLargeWorkspace"], true);
        assert_eq!(tree["tree"][0]["loaded"], false);
        assert_eq!(
            read_folder_children(nested.to_str().unwrap())["children"][0]["name"],
            "note.md"
        );
        for i in 0..300 {
            fs::write(root.path().join(format!("{i}.md")), "plain").unwrap();
        }
        let matches = search_folder(dir, "token", SearchMode::default(), &AtomicBool::new(false));
        assert_eq!(matches["truncated"], false);
        assert_eq!(matches["totalMatches"], 8);
        assert_eq!(matches["files"][0]["matches"][0]["matchStart"], 5);
        fs::write(nested.join("note.md"), "Token\n".repeat(9)).unwrap();
        let partial = search_folder(dir, "token", SearchMode::default(), &AtomicBool::new(false));
        assert_eq!(partial["totalMatches"], 8);
        assert_eq!(partial["truncated"], true);
    }
}
