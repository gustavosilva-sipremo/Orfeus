use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::models::{CoverDto, CoverHolder};
use crate::util;
use crate::AppState;

#[tauri::command]
pub fn list_covers(state: State<AppState>) -> Result<Vec<CoverDto>, String> {
    let conn = state.db.lock().map_err(|err| err.to_string())?;
    saved_covers(&conn, &state.data_dir)
}

#[tauri::command]
pub fn keep_image(state: State<AppState>, source: String) -> Result<String, String> {
    let bytes = fs::read(Path::new(&source)).map_err(|err| err.to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("The image is larger than 20 MB.".into());
    }
    let ext = util::image_ext(&bytes)
        .ok_or_else(|| "Unsupported image. Use JPG, PNG, WebP, GIF, or AVIF.".to_string())?;
    for folder in ["covers", "playlist-covers", "backgrounds"] {
        let Ok(entries) = fs::read_dir(state.data_dir.join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !path.is_file() || meta.len() != bytes.len() as u64 {
                continue;
            }
            if fs::read(&path).ok().as_deref() == Some(bytes.as_slice()) {
                return Ok(path.to_string_lossy().to_string());
            }
        }
    }
    let dir = state.data_dir.join("backgrounds");
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let dest = dir.join(format!("{}.{}", uuid::Uuid::new_v4(), ext));
    fs::write(&dest, &bytes).map_err(|err| err.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn stage_cover(state: State<AppState>, bytes: Vec<u8>) -> Result<String, String> {
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("The image is larger than 20 MB.".into());
    }
    let ext = util::image_ext(&bytes)
        .ok_or_else(|| "Unsupported image. Use JPG, PNG, WebP, GIF, or AVIF.".to_string())?;
    let dir = state.data_dir.join("cover-drops");
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    sweep_old_drops(&dir);
    let dest = dir.join(format!("{}.{}", uuid::Uuid::new_v4(), ext));
    fs::write(&dest, &bytes).map_err(|err| err.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn read_image(path: String) -> Result<tauri::ipc::Response, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err("Image not found.".into());
    }
    let bytes = fs::read(&source).map_err(|err| err.to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("The image is larger than 20 MB.".into());
    }
    if util::image_ext(&bytes).is_none() {
        return Err("This file is not a supported image.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

fn sweep_old_drops(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let cutoff = std::time::SystemTime::now()
        .checked_sub(std::time::Duration::from_secs(86_400))
        .unwrap_or(std::time::UNIX_EPOCH);
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.modified().ok().is_some_and(|time| time < cutoff) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub(crate) fn saved_covers(conn: &Connection, data_dir: &Path) -> Result<Vec<CoverDto>, String> {
    let mut groups: HashMap<String, CoverGroup> = HashMap::new();
    for folder in ["covers", "playlist-covers", "backgrounds"] {
        let dir = data_dir.join(folder);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() || !is_saved_image_name(&path) {
                continue;
            }
            let stored = path.to_string_lossy().to_string();
            let added_at = entry
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|time| time.as_secs() as i64)
                .unwrap_or(0);
            groups.insert(
                stored.clone(),
                CoverGroup {
                    path: stored,
                    holders: Vec::new(),
                    added_at,
                },
            );
        }
    }
    let mut tracks = conn
        .prepare("SELECT id, title, artist, cover_path FROM tracks WHERE cover_path IS NOT NULL AND deleted_at IS NULL ORDER BY title COLLATE NOCASE")
        .map_err(|err| err.to_string())?;
    let track_rows = tracks
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|err| err.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| err.to_string())?;
    drop(tracks);
    for (id, title, artist, cover) in track_rows {
        let Some(group) = groups.get_mut(&cover) else {
            continue;
        };
        group.holders.push(CoverHolder {
            kind: "track".into(),
            id,
            title,
            detail: artist,
        });
    }
    let mut playlists = conn
        .prepare("SELECT id, name, cover_path FROM playlists WHERE cover_path IS NOT NULL ORDER BY name COLLATE NOCASE")
        .map_err(|err| err.to_string())?;
    let playlist_rows = playlists
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|err| err.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| err.to_string())?;
    drop(playlists);
    for (id, name, cover) in playlist_rows {
        let Some(group) = groups.get_mut(&cover) else {
            continue;
        };
        group.holders.push(CoverHolder {
            kind: "playlist".into(),
            id,
            title: name,
            detail: String::new(),
        });
    }
    collapse_duplicate_covers(conn, data_dir, &mut groups);
    groups.retain(|path, group| {
        if !group.holders.is_empty() || is_background_file(data_dir, path) {
            return true;
        }
        let unused_search = Path::new(path)
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("incoming-"));
        if unused_search {
            util::remove_inside(data_dir, path);
        }
        false
    });
    let mut covers: Vec<CoverDto> = groups
        .into_values()
        .map(|group| {
            let titles: Vec<String> = group
                .holders
                .iter()
                .map(|holder| holder.title.clone())
                .collect();
            CoverDto {
                path: group.path.clone(),
                uses: titles.len() as u32,
                label: if titles.is_empty() {
                    "Saved image".into()
                } else {
                    cover_label(&titles)
                },
                added_at: group.added_at,
                holders: group.holders,
            }
        })
        .collect();
    covers.sort_by(|left, right| {
        right
            .uses
            .cmp(&left.uses)
            .then_with(|| left.path.cmp(&right.path))
    });
    Ok(covers)
}

fn collapse_duplicate_covers(
    conn: &Connection,
    data_dir: &Path,
    groups: &mut HashMap<String, CoverGroup>,
) {
    let mut by_len: HashMap<u64, Vec<String>> = HashMap::new();
    for path in groups.keys() {
        let Ok(meta) = fs::metadata(path) else {
            continue;
        };
        by_len.entry(meta.len()).or_default().push(path.clone());
    }
    let mut by_hash: HashMap<String, Vec<String>> = HashMap::new();
    for paths in by_len.into_values() {
        if paths.len() < 2 {
            continue;
        }
        for path in paths {
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            by_hash
                .entry(hex::encode(Sha256::digest(bytes)))
                .or_default()
                .push(path);
        }
    }
    for paths in by_hash.into_values() {
        if paths.len() < 2 {
            continue;
        }
        let Some(keeper) = paths
            .iter()
            .max_by_key(|path| {
                groups
                    .get(*path)
                    .map(|group| group.holders.len())
                    .unwrap_or(0)
            })
            .cloned()
        else {
            continue;
        };
        for path in paths {
            if path == keeper {
                continue;
            }
            let _ = conn.execute(
                "UPDATE tracks SET cover_path = ?1 WHERE cover_path = ?2",
                params![keeper, path],
            );
            let _ = conn.execute(
                "UPDATE playlists SET cover_path = ?1 WHERE cover_path = ?2",
                params![keeper, path],
            );
            let _ = conn.execute(
                "UPDATE playlists SET background_path = ?1 WHERE background_path = ?2",
                params![keeper, path],
            );
            if let Some(group) = groups.remove(&path) {
                if let Some(kept) = groups.get_mut(&keeper) {
                    kept.holders.extend(group.holders);
                }
            }
            util::remove_inside(data_dir, &path);
        }
    }
}

struct CoverGroup {
    path: String,
    holders: Vec<CoverHolder>,
    added_at: i64,
}

fn is_background_file(data_dir: &Path, path: &str) -> bool {
    Path::new(path).starts_with(data_dir.join("backgrounds"))
}

fn is_saved_image_name(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "avif")
    )
}

pub(crate) fn protected_cover(path: &str) -> bool {
    let normalized = path.replace('\\', "/");
    normalized == "builtin:rubens"
        || normalized == "/favicon.svg"
        || normalized.ends_with("/favicon.svg")
        || normalized.ends_with("Orpheus_and_Eurydice_by_Peter_Paul_Rubens.webp")
        || normalized.ends_with("Orpheus_and_Eurydice_by_Peter_Paul_Rubens.jpg")
}

pub(crate) fn forget_cover(conn: &Connection, data_dir: &Path, path: &str) -> Result<(), String> {
    if protected_cover(path) {
        return Err("The default background and the app icon stay in the app.".into());
    }
    let file = local_cover_file(data_dir, path)?;
    let stored = file.to_string_lossy().to_string();
    conn.execute(
        "UPDATE tracks SET cover_path = NULL WHERE cover_path = ?1 OR cover_path = ?2",
        params![path, stored],
    )
    .map_err(|err| err.to_string())?;
    conn.execute(
        "UPDATE playlists SET cover_path = NULL WHERE cover_path = ?1 OR cover_path = ?2",
        params![path, stored],
    )
    .map_err(|err| err.to_string())?;
    conn.execute(
        "UPDATE playlists SET background_path = NULL WHERE background_path = ?1 OR background_path = ?2",
        params![path, stored],
    )
    .map_err(|err| err.to_string())?;
    fs::remove_file(&file).map_err(|err| err.to_string())?;
    Ok(())
}

fn local_cover_file(data_dir: &Path, path: &str) -> Result<PathBuf, String> {
    let target = Path::new(path);
    if !target.is_file() {
        return Err("That cover is no longer on disk.".into());
    }
    let file = target.canonicalize().map_err(|err| err.to_string())?;
    let allowed = ["covers", "playlist-covers", "backgrounds"].iter().any(|folder| {
        let root = data_dir.join(folder);
        let root = root.canonicalize().unwrap_or(root);
        file.starts_with(&root)
    });
    if !allowed {
        return Err("Only covers saved in the library can be removed.".into());
    }
    Ok(file)
}

fn cover_label(titles: &[String]) -> String {
    match titles {
        [] => "Saved cover".to_string(),
        [title] => title.clone(),
        [title, _] => format!("{title} and 1 more"),
        [title, ..] => format!("{title} and {} more", titles.len() - 1),
    }
}

pub(crate) fn store_image(dir: &Path, id: &str, source: &Path) -> Result<String, String> {
    let bytes = fs::read(source).map_err(|err| err.to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("The image is larger than 20 MB.".into());
    }
    let ext = util::image_ext(&bytes)
        .ok_or_else(|| "Unsupported image. Use JPG, PNG, WebP, GIF, or AVIF.".to_string())?;
    fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    if let Some(existing) = identical_saved_image(dir, &bytes) {
        drop_owned_copies(dir, id, Some(Path::new(&existing)));
        return Ok(existing);
    }
    drop_owned_copies(dir, id, None);
    let dest = dir.join(format!("{id}-{}.{}", uuid::Uuid::new_v4(), ext));
    fs::write(&dest, &bytes).map_err(|err| err.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

fn identical_saved_image(dir: &Path, bytes: &[u8]) -> Option<String> {
    let parent = dir.parent()?;
    for folder in ["covers", "playlist-covers"] {
        let Ok(entries) = fs::read_dir(parent.join(folder)) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && fs::read(&path).ok().as_deref() == Some(bytes) {
                return Some(path.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn drop_owned_copies(dir: &Path, id: &str, keep: Option<&Path>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with(&format!("{id}.")) || name.starts_with(&format!("{id}-"))) {
            continue;
        }
        if keep.is_some_and(|path| path == entry.path()) {
            continue;
        }
        let _ = fs::remove_file(entry.path());
    }
}

pub(crate) fn release_cover(conn: &Connection, data_dir: &Path, path: &str) {
    if protected_cover(path) {
        return;
    }
    let tracks: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM tracks WHERE cover_path = ?1",
            [path],
            |row| row.get(0),
        )
        .unwrap_or(1);
    let playlists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM playlists WHERE cover_path = ?1 OR background_path = ?1",
            [path],
            |row| row.get(0),
        )
        .unwrap_or(1);
    if tracks + playlists == 0 {
        util::remove_inside(data_dir, path);
    }
}

