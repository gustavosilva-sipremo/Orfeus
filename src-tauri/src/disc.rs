use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "linux")]
use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use crate::models::OpticalDrive;
use crate::AppState;

const AUDIO_LIMIT_MS: i64 = 80 * 60 * 1000;
const AUDIO_TRACKS: usize = 99;
const CD_BYTES: u64 = 680 * 1_000_000;
const DVD_BYTES: u64 = 4_500 * 1_000_000;
const PCM_SECTOR: u64 = 2352;
const PCM_MIN: u64 = 300 * PCM_SECTOR;

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
struct Lsblk {
    blockdevices: Vec<Block>,
}

#[cfg(target_os = "linux")]
#[derive(Deserialize)]
struct Block {
    name: String,
    size: Option<String>,
    model: Option<String>,
    #[serde(default)]
    children: Vec<Block>,
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn list_drives() -> Result<Vec<OpticalDrive>, String> {
    let output = Command::new("lsblk")
        .args(["-J", "-o", "NAME,SIZE,MODEL"])
        .output()
        .map_err(|err| format!("Could not list drives. Install util-linux (lsblk).\n\n{err}"))?;
    if !output.status.success() {
        return Err(with_output("Could not list optical drives.", &output));
    }
    let parsed: Lsblk = serde_json::from_slice(&output.stdout).map_err(|err| {
        with_text(
            &format!("Could not read the drive list. {err}"),
            &String::from_utf8_lossy(&output.stdout),
        )
    })?;
    let mut drives = Vec::new();
    collect(&parsed.blockdevices, &mut drives);
    Ok(drives)
}

#[cfg(target_os = "linux")]
fn collect(blocks: &[Block], drives: &mut Vec<OpticalDrive>) {
    for block in blocks {
        if block.name.starts_with("sr") {
            drives.push(OpticalDrive {
                device: format!("/dev/{}", block.name),
                label: block
                    .model
                    .clone()
                    .unwrap_or_else(|| "Optical drive".into()),
                size: block.size.clone().unwrap_or_default(),
            });
        }
        if !block.children.is_empty() {
            collect(&block.children, drives);
        }
    }
}

#[tauri::command]
pub fn burn_disc(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    kind: String,
    device: String,
    track_ids: Vec<String>,
) -> Result<(), String> {
    if !device_ok(&device) {
        return Err("Choose an optical drive from the list.".into());
    }
    if track_ids.is_empty() {
        return Err("Choose at least one track.".into());
    }
    if kind != "audio" && kind != "cd" && kind != "dvd" {
        return Err("Choose an audio CD, a data CD, or a data DVD.".into());
    }
    let jobs = tracks(&state, &track_ids)?;
    if let Some(reason) = capacity_error(&kind, &jobs) {
        return Err(reason);
    }
    let dir = std::env::temp_dir().join(format!("orfeus-burn-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let result = burn(&app, &dir, &kind, &device, &jobs);
    let _ = std::fs::remove_dir_all(&dir);
    result
}

struct Job {
    title: String,
    path: String,
    duration_ms: i64,
    size: u64,
}

fn tracks(state: &tauri::State<'_, AppState>, ids: &[String]) -> Result<Vec<Job>, String> {
    let conn = state
        .db
        .lock()
        .map_err(|_| "The library is busy.".to_string())?;
    let mut jobs = Vec::new();
    for id in ids {
        let row = conn
            .query_row(
                "SELECT title, path, duration_ms FROM tracks WHERE id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .map_err(|_| "A selected track is no longer in the library.".to_string())?;
        if !Path::new(&row.1).is_file() {
            return Err(format!("{} is missing from disk.", row.0));
        }
        let size = std::fs::metadata(&row.1)
            .map(|meta| meta.len())
            .unwrap_or(0);
        jobs.push(Job {
            title: row.0,
            path: row.1,
            duration_ms: row.2,
            size,
        });
    }
    Ok(jobs)
}

fn burn(app: &AppHandle, dir: &Path, kind: &str, device: &str, jobs: &[Job]) -> Result<(), String> {
    let medium = medium_state(device)?;
    let _ = app.emit("disc://progress", "Preparing the tracks");
    let mut maps = Vec::new();
    for (index, job) in jobs.iter().enumerate() {
        let ext = Path::new(&job.path)
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("audio");
        let name = if kind == "audio" {
            format!("/{}.wav", disc_name(&job.title, index + 1))
        } else {
            format!("/{}.{}", disc_name(&job.title, index + 1), ext)
        };
        let source = if kind == "audio" {
            let wav = dir.join(format!("{index:02}.wav"));
            let output = crate::util::command("ffmpeg")
                .args([
                    "-y",
                    "-i",
                    &job.path,
                    "-ar",
                    "44100",
                    "-ac",
                    "2",
                    "-c:a",
                    "pcm_s16le",
                ])
                .arg(&wav)
                .output()
                .map_err(|err| format!("Install ffmpeg to burn an audio CD.\n\n{err}"))?;
            if !output.status.success() {
                return Err(with_output(
                    &format!("Could not prepare {}.", job.title),
                    &output,
                ));
            }
            wav
        } else {
            Path::new(&job.path).to_path_buf()
        };
        maps.push((source, name));
    }
    let _ = app.emit("disc://progress", "Writing the disc");
    if let Some(reason) = media_mismatch(kind, &medium.family) {
        return Err(reason);
    }
    if kind == "audio" {
        let wavs: Vec<PathBuf> = maps.into_iter().map(|(source, _)| source).collect();
        if !cfg!(windows) {
            release_drive(device);
        }
        return burn_audio(device, medium.state, &wavs);
    }
    release_drive(device);
    let mut args = vec!["-outdev".into(), burn_target(device)];
    if medium.state == Medium::Written {
        args.push("-blank".into());
        args.push("as_needed".into());
    }
    args.extend(["-joliet".into(), "on".into(), "-close".into(), "on".into()]);
    for (source, name) in &maps {
        args.push("-map".into());
        args.push(source.to_string_lossy().into_owned());
        args.push(name.clone());
    }
    args.push("-commit".into());
    match run_xorriso(&args) {
        Ok(()) => Ok(()),
        Err(message) if medium.state == Medium::Written && blank_failure(&message) => {
            Err(not_erasable("disc"))
        }
        Err(message) => Err(message),
    }
}

fn burn_audio(device: &str, medium: Medium, wavs: &[PathBuf]) -> Result<(), String> {
    #[cfg(windows)]
    {
        return burn_audio_windows(device, medium, wavs);
    }
    #[cfg(not(windows))]
    {
        burn_audio_cdrskin(device, medium, wavs)
    }
}

fn cdrskin_args(device: &str, medium: Medium, wavs: &[PathBuf]) -> Vec<String> {
    let mut args = vec!["gracetime=0".into(), format!("dev={device}")];
    if medium == Medium::Written {
        args.push("blank=as_needed".into());
    }
    args.extend(["-v".into(), "-tao".into(), "-audio".into(), "-pad".into()]);
    for wav in wavs {
        args.push(wav.to_string_lossy().into_owned());
    }
    args
}

fn burn_audio_cdrskin(device: &str, medium: Medium, wavs: &[PathBuf]) -> Result<(), String> {
    let args = cdrskin_args(device, medium, wavs);
    let output = crate::util::command("cdrskin")
        .args(&args)
        .output()
        .map_err(|err| {
            format!(
                "Install cdrskin to burn an audio CD. On Arch, the package is libburn.\n\n{err}"
            )
        })?;
    if output.status.success() {
        return Ok(());
    }
    let message = full_failure(&command_text(&output));
    if medium == Medium::Written && blank_failure(&message) {
        Err(not_erasable("CD"))
    } else {
        Err(message)
    }
}

fn padded_pcm_len(len: u64) -> u64 {
    let mut target = len.max(PCM_MIN);
    let rem = target % PCM_SECTOR;
    if rem != 0 {
        target += PCM_SECTOR - rem;
    }
    target
}

fn pad_pcm_file(path: &Path) -> Result<(), String> {
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .map_err(|err| err.to_string())?;
    let len = file.metadata().map_err(|err| err.to_string())?.len();
    let target = padded_pcm_len(len);
    if target > len {
        file.set_len(target).map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[cfg_attr(not(windows), allow(dead_code))]
fn wav_to_padded_pcm(wav: &Path, pcm: &Path) -> Result<(), String> {
    let output = crate::util::command("ffmpeg")
        .args(["-y", "-i"])
        .arg(wav)
        .args([
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "44100",
            "-ac",
            "2",
        ])
        .arg(pcm)
        .output()
        .map_err(|err| format!("Install ffmpeg to burn an audio CD.\n\n{err}"))?;
    if !output.status.success() || !pcm.is_file() {
        return Err(with_output("Could not prepare an audio track.", &output));
    }
    pad_pcm_file(pcm)
}

fn not_erasable(kind: &str) -> String {
    format!(
        "This disc already has data and cannot be erased. Use a blank {kind} or a rewritable one."
    )
}

fn command_text(output: &std::process::Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

fn with_output(summary: &str, output: &std::process::Output) -> String {
    with_text(summary, &command_text(output))
}

fn with_text(summary: &str, text: &str) -> String {
    let full = text.trim();
    if full.is_empty() || full == summary {
        summary.to_string()
    } else {
        format!("{summary}\n\n{full}")
    }
}

fn full_failure(text: &str) -> String {
    with_text(&xorriso_reason(text), text)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Medium {
    Blank,
    Written,
    Unknown,
}

struct SeenDisc {
    state: Medium,
    family: String,
}

fn medium_state(device: &str) -> Result<SeenDisc, String> {
    let output = crate::util::command("xorriso")
        .args(["-outdev", &burn_target(device), "-toc"])
        .output()
        .map_err(|err| format!("Install xorriso to burn a disc.\n\n{err}"))?;
    let text = command_text(&output);
    Ok(SeenDisc {
        state: classify_medium(&text, output.status.success())?,
        family: media_family(&text),
    })
}

fn media_family(text: &str) -> String {
    let Some(line) = text
        .lines()
        .find(|line| line.to_lowercase().contains("media current"))
    else {
        return String::new();
    };
    let lower = line.to_lowercase();
    if lower.contains("dvd") || lower.contains("bd-") {
        "dvd".into()
    } else if lower.contains("cd") {
        "cd".into()
    } else {
        String::new()
    }
}

fn media_mismatch(kind: &str, family: &str) -> Option<String> {
    if kind == "dvd" && family == "cd" {
        return Some("The drive has a CD. Choose Data CD, or insert a DVD.".into());
    }
    if kind != "dvd" && family == "dvd" {
        return Some("The drive has a DVD. Choose Data DVD, or insert a CD.".into());
    }
    None
}

fn release_drive(device: &str) {
    if cfg!(windows) {
        let Some(letter) = drive_letter(device) else {
            return;
        };
        let _ = crate::util::command("mountvol")
            .args([format!("{letter}:"), "/p".into()])
            .output();
        return;
    }
    let _ = crate::util::command("udisksctl")
        .args(["unmount", "-b", device])
        .output();
}

fn classify_medium(text: &str, success: bool) -> Result<Medium, String> {
    let lower = text.to_lowercase();
    if lower.contains("no disc")
        || lower.contains("no medium")
        || lower.contains("cannot load")
        || lower.contains("no such device")
    {
        return Err(with_text(
            "Put a disc in the drive and close the tray.",
            text,
        ));
    }
    if lower.contains("is blank") {
        return Ok(Medium::Blank);
    }
    if lower.contains("is written") || lower.contains("is appendable") {
        return Ok(Medium::Written);
    }
    if success {
        return Ok(Medium::Unknown);
    }
    Err(full_failure(text))
}

fn blank_failure(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("blank")
        || lower.contains("not empty")
        || lower.contains("medium not writable")
        || lower.contains("not erasable")
}

fn run_xorriso(args: &[String]) -> Result<(), String> {
    let output = crate::util::command("xorriso")
        .args(args)
        .output()
        .map_err(|err| format!("Install xorriso to burn a disc.\n\n{err}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(full_failure(&command_text(&output)))
}

fn xorriso_reason(text: &str) -> String {
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter(|line| !line.to_lowercase().contains("-abort_on"))
        .collect();
    let failure = lines.iter().rev().find(|line| {
        let lower = line.to_lowercase();
        lower.contains("failure") || lower.contains("sorry") || lower.contains("fatal")
    });
    let line = failure
        .or_else(|| lines.last())
        .copied()
        .unwrap_or("The disc could not be written.");
    let line = line
        .trim_start_matches("xorriso :")
        .trim_start_matches("xorriso:")
        .trim();
    if line.is_empty() {
        "The disc could not be written.".into()
    } else {
        line.to_string()
    }
}

fn device_ok(device: &str) -> bool {
    if let Some(rest) = device.strip_prefix("/dev/sr") {
        return !rest.is_empty() && rest.chars().all(|char| char.is_ascii_digit());
    }
    drive_letter(device).is_some() || cdrom_unit(device).is_some()
}

fn cdrom_unit(device: &str) -> Option<String> {
    let text = device.trim();
    let rest = text
        .get(5..)
        .filter(|_| text.len() > 5 && text[..5].eq_ignore_ascii_case("cdrom"))?;
    if rest.is_empty() || !rest.chars().all(|char| char.is_ascii_digit()) {
        return None;
    }
    Some(rest.to_string())
}

fn drive_letter(device: &str) -> Option<char> {
    let bytes = device.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Some((bytes[0] as char).to_ascii_uppercase());
    }
    None
}

fn windows_burn_target(device: &str) -> Option<String> {
    if let Some(letter) = drive_letter(device) {
        return Some(format!(r"\\.\{letter}:"));
    }
    cdrom_unit(device).map(|unit| format!(r"\\.\CDROM{unit}"))
}

fn burn_target(device: &str) -> String {
    if cfg!(windows) {
        if let Some(target) = windows_burn_target(device) {
            return target;
        }
    }
    device.to_string()
}

fn capacity_error(kind: &str, jobs: &[Job]) -> Option<String> {
    if kind == "audio" {
        if jobs.len() > AUDIO_TRACKS {
            return Some("An audio CD holds 99 tracks.".into());
        }
        let total: i64 = jobs.iter().map(|job| job.duration_ms.max(0)).sum();
        if total > AUDIO_LIMIT_MS {
            return Some("An audio CD holds about 80 minutes. Choose fewer tracks.".into());
        }
        return None;
    }
    let total: u64 = jobs.iter().map(|job| job.size).sum();
    let (limit, label) = if kind == "dvd" {
        (DVD_BYTES, "DVD")
    } else {
        (CD_BYTES, "CD")
    };
    if total > limit {
        return Some(format!(
            "These files are larger than a data {label} can hold."
        ));
    }
    None
}

#[cfg(any(target_os = "windows", test))]
fn console_text(bytes: &[u8]) -> String {
    let units = if bytes.starts_with(&[0xFF, 0xFE]) {
        Some(&bytes[2..])
    } else if bytes.len() >= 4
        && bytes.len() % 2 == 0
        && bytes.iter().skip(1).step_by(2).all(|byte| *byte == 0)
    {
        Some(bytes)
    } else {
        None
    };
    if let Some(encoded) = units {
        let wide: Vec<u16> = encoded
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        return String::from_utf16_lossy(&wide);
    }
    String::from_utf8_lossy(bytes)
        .trim_start_matches('\u{feff}')
        .to_string()
}

#[cfg(any(target_os = "windows", test))]
fn json_str<'a>(row: &'a serde_json::Value, name: &str) -> Option<&'a str> {
    row.as_object()?
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .and_then(|(_, value)| value.as_str())
}

#[cfg(any(target_os = "windows", test))]
fn normalize_drive(raw: &str) -> Option<String> {
    let text = raw
        .trim()
        .trim_start_matches(r"\\.\")
        .trim_start_matches(r"\\?\")
        .trim_end_matches(['\\', '/']);
    if let Some(letter) = drive_letter(text) {
        return Some(format!("{letter}:"));
    }
    cdrom_unit(text).map(|unit| format!("CDROM{unit}"))
}

#[cfg(any(target_os = "windows", test))]
fn drives_from_windows_json(text: &str) -> Result<Vec<OpticalDrive>, String> {
    let text = text.trim();
    if text.is_empty() || text == "null" {
        return Ok(Vec::new());
    }
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|_| "Could not read the drive list.".to_string())?;
    let rows = match value {
        serde_json::Value::Array(rows) => rows,
        other => vec![other],
    };
    let mut drives = Vec::new();
    for row in rows {
        let raw = json_str(&row, "Drive")
            .or_else(|| json_str(&row, "DeviceID"))
            .unwrap_or("");
        let Some(device) = normalize_drive(raw) else {
            continue;
        };
        let name = json_str(&row, "Name").unwrap_or("Optical drive");
        let media = json_str(&row, "MediaType").unwrap_or("").trim();
        let label = if media.is_empty() {
            name.to_string()
        } else {
            format!("{name} · {media}")
        };
        drives.push(OpticalDrive {
            device,
            label,
            size: String::new(),
        });
    }
    Ok(drives)
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub fn list_drives() -> Result<Vec<OpticalDrive>, String> {
    let output = crate::util::command("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; Get-CimInstance Win32_CDROMDrive | Select-Object Drive,DeviceID,Name,MediaType | ConvertTo-Json -Compress",
        ])
        .output()
        .map_err(|err| format!("Could not list optical drives.\n\n{err}"))?;
    if !output.status.success() {
        return Err(with_output("Could not list optical drives.", &output));
    }
    let text = console_text(&output.stdout);
    drives_from_windows_json(&text).map_err(|err| with_text(&err, &text))
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
#[tauri::command]
pub fn list_drives() -> Result<Vec<OpticalDrive>, String> {
    Ok(Vec::new())
}

#[tauri::command]
pub fn read_disc(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    device: String,
) -> Result<String, String> {
    if !device_ok(&device) {
        return Err("Choose an optical drive from the list.".into());
    }
    let _ = app.emit("disc://progress", "Reading the disc");
    let dir = state.data_dir.join(format!("disc-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let cdda = audio_track_count(&device)?;
    let tracks = if let Some(count) = cdda {
        rip_cdda(&app, &device, count, &dir)?
    } else {
        copy_data_audio(&app, &device, &dir)?
    };
    if tracks.is_empty() {
        return Err("This disc has no music tracks.".into());
    }
    let ids = crate::library::adopt_files(&state, &tracks)?;
    let name = disc_label(&device).unwrap_or_else(|| {
        if cdda.is_some() {
            "Audio CD".into()
        } else {
            "Data disc".into()
        }
    });
    let conn = state
        .db
        .lock()
        .map_err(|_| "The library is busy.".to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO playlists (id, name, cover_path, loop_mode, created_at) VALUES (?1, ?2, NULL, 'off', ?3)",
        rusqlite::params![id, name, crate::util::now_secs()],
    )
    .map_err(|err| err.to_string())?;
    for (position, track_id) in ids.iter().enumerate() {
        conn.execute(
            "INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?1, ?2, ?3)",
            rusqlite::params![id, track_id, position as i64],
        )
        .map_err(|err| err.to_string())?;
    }
    let _ = app.emit("disc://progress", "Playlist ready");
    Ok(id)
}

fn audio_track_count(device: &str) -> Result<Option<usize>, String> {
    #[cfg(windows)]
    {
        return windows_audio_track_count(device);
    }
    #[cfg(not(windows))]
    {
        let output = crate::util::command("cdparanoia")
            .args(["-Q", "-d", device])
            .output();
        let Ok(output) = output else {
            return Ok(None);
        };
        let text = command_text(&output);
        let count = cdda_tracks(&text);
        if count > 0 {
            return Ok(Some(count));
        }
        if text.to_lowercase().contains("unable to open") || text.to_lowercase().contains("no disc")
        {
            return Err(with_text(
                "Put a disc in the drive and close the tray.",
                &text,
            ));
        }
        Ok(None)
    }
}

fn cdda_tracks(text: &str) -> usize {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            let (index, rest) = line.split_once('.')?;
            if !rest.starts_with(|char: char| char.is_whitespace()) {
                return None;
            }
            let index = index.trim();
            if index.is_empty() || !index.chars().all(|char| char.is_ascii_digit()) {
                return None;
            }
            Some(())
        })
        .count()
}

#[cfg(not(windows))]
fn windows_root(_device: &str) -> Option<PathBuf> {
    None
}

#[cfg(windows)]
fn windows_root(device: &str) -> Option<PathBuf> {
    if let Some(letter) = drive_letter(device) {
        return Some(PathBuf::from(format!(r"{letter}:\")));
    }
    let unit = cdrom_unit(device)?;
    let want: u32 = unit.parse().ok()?;
    let letters = cdrom_letters();
    for letter in &letters {
        let path = format!(r"\\.\{letter}:");
        if let Some(number) = device_number(&path) {
            if number == want {
                return Some(PathBuf::from(format!(r"{letter}:\")));
            }
        }
    }
    (letters.len() == 1).then(|| PathBuf::from(format!(r"{}:\", letters[0])))
}

fn rip_cdda(
    app: &AppHandle,
    device: &str,
    count: usize,
    dir: &Path,
) -> Result<Vec<PathBuf>, String> {
    #[cfg(windows)]
    {
        let _ = count;
        return rip_cdda_windows(app, device, dir);
    }
    #[cfg(not(windows))]
    {
        release_drive(device);
        let mut files = Vec::new();
        for index in 1..=count {
            let _ = app.emit(
                "disc://progress",
                format!("Reading track {index} of {count}"),
            );
            let wav = dir.join(format!("{index:02}.wav"));
            let output = crate::util::command("cdparanoia")
                .args(["-d", device, "-w", "--", &index.to_string()])
                .arg(&wav)
                .output()
                .map_err(|err| format!("Install cdparanoia to read an audio CD.\n\n{err}"))?;
            if !output.status.success() || !wav.is_file() {
                return Err(with_output(
                    &format!("Could not read track {index}."),
                    &output,
                ));
            }
            files.push(store_wav(wav));
        }
        Ok(files)
    }
}

fn store_wav(wav: PathBuf) -> PathBuf {
    let flac = wav.with_extension("flac");
    let encoded = crate::util::command("ffmpeg")
        .args(["-y", "-i"])
        .arg(&wav)
        .args(["-c:a", "flac"])
        .arg(&flac)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if encoded && flac.is_file() {
        let _ = std::fs::remove_file(&wav);
        flac
    } else {
        wav
    }
}

fn copy_data_audio(app: &AppHandle, device: &str, dir: &Path) -> Result<Vec<PathBuf>, String> {
    let mount = mount_disc(device)?;
    let _ = app.emit("disc://progress", "Copying music from the disc");
    let mut found = Vec::new();
    for entry in walkdir::WalkDir::new(&mount)
        .into_iter()
        .filter_map(Result::ok)
    {
        if entry.file_type().is_file() && crate::util::is_audio_path(entry.path()) {
            found.push(entry.into_path());
        }
    }
    found.sort();
    let mut files = Vec::new();
    for (index, source) in found.iter().enumerate() {
        let ext = source
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("audio");
        let dest = dir.join(format!("{:02}.{}", index + 1, ext));
        std::fs::copy(source, &dest).map_err(|err| err.to_string())?;
        files.push(dest);
    }
    Ok(files)
}

fn mount_disc(device: &str) -> Result<PathBuf, String> {
    if let Some(root) = windows_root(device) {
        if root.is_dir() {
            return Ok(root);
        }
        return Err("Put a data disc in the drive and close the tray.".into());
    }
    if let Some(path) = mounted_at(device)? {
        return Ok(path);
    }
    let output = crate::util::command("udisksctl")
        .args(["mount", "-b", device])
        .output()
        .map_err(|err| format!("Could not open this data disc. Install udisks.\n\n{err}"))?;
    let text = command_text(&output);
    if let Some(path) = text.split(" at ").nth(1) {
        let path = PathBuf::from(path.trim());
        if path.is_dir() {
            return Ok(path);
        }
    }
    if let Some(path) = mounted_at(device)? {
        return Ok(path);
    }
    Err(with_text(
        "This disc has no CD audio and could not be opened as a data disc.",
        &text,
    ))
}

fn mounted_at(device: &str) -> Result<Option<PathBuf>, String> {
    let output = crate::util::command("findmnt")
        .args(["-nr", "-o", "TARGET", "-S", device])
        .output()
        .map_err(|err| format!("Could not see where the disc is mounted.\n\n{err}"))?;
    let text = String::from_utf8_lossy(&output.stdout);
    let path = text.lines().find_map(|line| {
        let path = PathBuf::from(line.trim());
        path.is_dir().then_some(path)
    });
    Ok(path)
}

fn disc_label(device: &str) -> Option<String> {
    if cfg!(windows) {
        return None;
    }
    let output = crate::util::command("blkid")
        .args(["-o", "value", "-s", "LABEL", device])
        .output()
        .ok()?;
    let label = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!label.is_empty()).then_some(label)
}

#[cfg(any(windows, test))]
struct TocTrack {
    number: u8,
    control: u8,
    minute: u8,
    second: u8,
    frame: u8,
}

#[cfg(any(windows, test))]
struct AudioSpan {
    number: usize,
    start_lba: i32,
    end_lba: i32,
}

#[cfg(any(windows, test))]
fn msf_to_lba(minute: u8, second: u8, frame: u8) -> i32 {
    (minute as i32 * 60 + second as i32) * 75 + frame as i32 - 150
}

#[cfg(any(windows, test))]
fn audio_spans(entries: &[TocTrack]) -> Vec<AudioSpan> {
    let mut spans = Vec::new();
    for index in 0..entries.len().saturating_sub(1) {
        let track = &entries[index];
        if track.number == 0 || track.number == 0xAA || track.control & 0x04 != 0 {
            continue;
        }
        let start = msf_to_lba(track.minute, track.second, track.frame);
        let next = &entries[index + 1];
        let end = msf_to_lba(next.minute, next.second, next.frame);
        if end <= start {
            continue;
        }
        spans.push(AudioSpan {
            number: track.number as usize,
            start_lba: start,
            end_lba: end,
        });
    }
    spans
}

#[cfg(any(windows, test))]
fn wav_header(data_len: u32) -> [u8; 44] {
    let mut header = [0u8; 44];
    header[0..4].copy_from_slice(b"RIFF");
    header[4..8].copy_from_slice(&(36 + data_len).to_le_bytes());
    header[8..12].copy_from_slice(b"WAVE");
    header[12..16].copy_from_slice(b"fmt ");
    header[16..20].copy_from_slice(&16u32.to_le_bytes());
    header[20..22].copy_from_slice(&1u16.to_le_bytes());
    header[22..24].copy_from_slice(&2u16.to_le_bytes());
    header[24..28].copy_from_slice(&44100u32.to_le_bytes());
    header[28..32].copy_from_slice(&176400u32.to_le_bytes());
    header[32..34].copy_from_slice(&4u16.to_le_bytes());
    header[34..36].copy_from_slice(&16u16.to_le_bytes());
    header[36..40].copy_from_slice(b"data");
    header[40..44].copy_from_slice(&data_len.to_le_bytes());
    header
}

#[cfg(windows)]
fn burn_audio_windows(device: &str, medium: Medium, wavs: &[PathBuf]) -> Result<(), String> {
    let mut raws = Vec::new();
    for wav in wavs {
        let pcm = wav.with_extension("pcm");
        wav_to_padded_pcm(wav, &pcm)?;
        raws.push(pcm);
    }
    let dir = wavs
        .first()
        .and_then(|path| path.parent())
        .ok_or_else(|| "Could not prepare the audio CD.".to_string())?;
    let manifest = dir.join("tracks.txt");
    let script = dir.join("burn.ps1");
    let source = dir.join("imapi_audio.cs");
    let mut lines = String::new();
    for raw in &raws {
        lines.push_str(&raw.to_string_lossy());
        lines.push('\n');
    }
    std::fs::write(&manifest, lines).map_err(|err| err.to_string())?;
    std::fs::write(&source, include_str!("imapi_audio.cs")).map_err(|err| err.to_string())?;
    std::fs::write(
        &script,
        "$ErrorActionPreference = 'Stop'\n$source = Get-Content -LiteralPath $env:ORFEUS_BURN_CS -Raw\nAdd-Type -TypeDefinition $source -Language CSharp\n[OrfeusAudio]::Burn($env:ORFEUS_DEVICE, $env:ORFEUS_ERASE, $env:ORFEUS_MANIFEST)\n",
    )
    .map_err(|err| err.to_string())?;
    let erase = if medium == Medium::Written { "1" } else { "0" };
    let output = crate::util::command("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script)
        .env("ORFEUS_DEVICE", device)
        .env("ORFEUS_ERASE", erase)
        .env("ORFEUS_BURN_CS", &source)
        .env("ORFEUS_MANIFEST", &manifest)
        .output()
        .map_err(|err| format!("Could not start the Windows disc writer.\n\n{err}"))?;
    if output.status.success() {
        return Ok(());
    }
    let message = full_failure(&command_text(&output));
    if medium == Medium::Written && blank_failure(&message) {
        Err(not_erasable("CD"))
    } else {
        Err(message)
    }
}

#[cfg(windows)]
fn windows_audio_track_count(device: &str) -> Result<Option<usize>, String> {
    let found = read_disc_audio(device);
    match found {
        TocRead::Audio(spans) if !spans.is_empty() => Ok(Some(spans.len())),
        TocRead::NoDisc => Err("Put a disc in the drive and close the tray.".into()),
        TocRead::Busy => Err(
            "Windows blocked access to the drive. Close other programs using it and try again."
                .into(),
        ),
        _ => Ok(None),
    }
}

#[cfg(windows)]
enum TocRead {
    Audio(Vec<AudioSpan>),
    TryData,
    NoDisc,
    Busy,
}

#[cfg(windows)]
fn read_disc_audio(device: &str) -> TocRead {
    let handle = match open_drive(&burn_target(device)) {
        Ok(handle) => handle,
        Err(code) if no_medium(code) => return TocRead::NoDisc,
        Err(code) if drive_busy(code) => return TocRead::Busy,
        Err(_) => return TocRead::TryData,
    };
    match read_toc(&handle) {
        Ok(spans) if spans.is_empty() => TocRead::TryData,
        Ok(spans) => TocRead::Audio(spans),
        Err(code) if no_medium(code) => TocRead::NoDisc,
        Err(_) => TocRead::TryData,
    }
}

#[cfg(windows)]
fn no_medium(code: u32) -> bool {
    matches!(code, 21 | 1110 | 1112)
}

#[cfg(windows)]
fn drive_busy(code: u32) -> bool {
    matches!(code, 5 | 32)
}

#[cfg(windows)]
fn rip_cdda_windows(app: &AppHandle, device: &str, dir: &Path) -> Result<Vec<PathBuf>, String> {
    let spans =
        match read_disc_audio(device) {
            TocRead::Audio(spans) if !spans.is_empty() => spans,
            TocRead::NoDisc => return Err("Put a disc in the drive and close the tray.".into()),
            TocRead::Busy => return Err(
                "Windows blocked access to the drive. Close other programs using it and try again."
                    .into(),
            ),
            _ => return Err("Could not read this audio CD.".into()),
        };
    let handle = open_drive(&burn_target(device)).map_err(|code| {
        if no_medium(code) {
            "Put a disc in the drive and close the tray.".into()
        } else if drive_busy(code) {
            "Windows blocked access to the drive. Close other programs using it and try again."
                .into()
        } else {
            format!("Could not open the drive (Windows error {code}).")
        }
    })?;
    let total = spans.len();
    let mut files = Vec::new();
    for (index, span) in spans.iter().enumerate() {
        let _ = app.emit(
            "disc://progress",
            format!("Reading track {} of {total}", index + 1),
        );
        let wav = dir.join(format!("{:02}.wav", index + 1));
        write_span(handle.0, span, &wav)?;
        if !wav.is_file() {
            return Err(format!("Could not read track {}.", index + 1));
        }
        files.push(store_wav(wav));
    }
    Ok(files)
}

#[cfg(windows)]
const GENERIC_READ: u32 = 0x8000_0000;
#[cfg(windows)]
const GENERIC_WRITE: u32 = 0x4000_0000;
#[cfg(windows)]
const FILE_SHARE_READ: u32 = 1;
#[cfg(windows)]
const FILE_SHARE_WRITE: u32 = 2;
#[cfg(windows)]
const OPEN_EXISTING: u32 = 3;
#[cfg(windows)]
const INVALID_HANDLE: isize = -1;
#[cfg(windows)]
const IOCTL_CDROM_READ_TOC: u32 = 0x24000;
#[cfg(windows)]
const IOCTL_CDROM_RAW_READ: u32 = 0x2403E;
#[cfg(windows)]
const IOCTL_STORAGE_GET_DEVICE_NUMBER: u32 = 0x002D_1080;
#[cfg(windows)]
const DRIVE_CDROM: u32 = 5;
#[cfg(windows)]
const CDDA_MODE: u32 = 2;

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy)]
struct TrackData {
    reserved: u8,
    control_adr: u8,
    track_number: u8,
    reserved1: u8,
    address: [u8; 4],
}

#[cfg(windows)]
#[repr(C)]
struct CdromToc {
    length: [u8; 2],
    first_track: u8,
    last_track: u8,
    tracks: [TrackData; 100],
}

#[cfg(windows)]
#[repr(C)]
struct RawReadInfo {
    disk_offset: i64,
    sector_count: u32,
    track_mode: u32,
}

#[cfg(windows)]
#[repr(C)]
struct StorageDeviceNumber {
    device_type: u32,
    device_number: u32,
    partition_number: u32,
}

#[cfg(windows)]
struct DriveHandle(isize);

#[cfg(windows)]
impl Drop for DriveHandle {
    fn drop(&mut self) {
        if self.0 != INVALID_HANDLE {
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(windows)]
extern "system" {
    fn CreateFileW(
        name: *const u16,
        access: u32,
        share: u32,
        security: *const u8,
        disposition: u32,
        flags: u32,
        template: *mut u8,
    ) -> isize;
    fn DeviceIoControl(
        handle: isize,
        code: u32,
        input: *const u8,
        input_len: u32,
        output: *mut u8,
        output_len: u32,
        returned: *mut u32,
        overlapped: *mut u8,
    ) -> i32;
    fn CloseHandle(handle: isize) -> i32;
    fn GetLastError() -> u32;
    fn GetDriveTypeW(root: *const u16) -> u32;
}

#[cfg(windows)]
fn open_drive(path: &str) -> Result<DriveHandle, u32> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = std::ffi::OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let mut handle = CreateFileW(
            wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            0,
            std::ptr::null_mut(),
        );
        if handle == INVALID_HANDLE {
            handle = CreateFileW(
                wide.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            );
        }
        if handle == INVALID_HANDLE {
            Err(GetLastError())
        } else {
            Ok(DriveHandle(handle))
        }
    }
}

#[cfg(windows)]
fn read_toc(handle: &DriveHandle) -> Result<Vec<AudioSpan>, u32> {
    let mut toc = CdromToc {
        length: [0, 0],
        first_track: 0,
        last_track: 0,
        tracks: [TrackData {
            reserved: 0,
            control_adr: 0,
            track_number: 0,
            reserved1: 0,
            address: [0, 0, 0, 0],
        }; 100],
    };
    let mut returned = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_CDROM_READ_TOC,
            std::ptr::null(),
            0,
            &mut toc as *mut CdromToc as *mut u8,
            std::mem::size_of::<CdromToc>() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(unsafe { GetLastError() });
    }
    if toc.last_track < toc.first_track {
        return Ok(Vec::new());
    }
    let count = (toc.last_track - toc.first_track) as usize + 1;
    let mut entries = Vec::new();
    for index in 0..=count {
        let Some(track) = toc.tracks.get(index) else {
            break;
        };
        entries.push(TocTrack {
            number: track.track_number,
            control: track.control_adr & 0x0F,
            minute: track.address[1],
            second: track.address[2],
            frame: track.address[3],
        });
    }
    Ok(audio_spans(&entries))
}

#[cfg(windows)]
fn read_sectors(handle: isize, lba: i32, count: u32) -> Result<Vec<u8>, u32> {
    let info = RawReadInfo {
        disk_offset: i64::from(lba) * PCM_SECTOR as i64,
        sector_count: count,
        track_mode: CDDA_MODE,
    };
    let mut buffer = vec![0u8; count as usize * PCM_SECTOR as usize];
    let mut returned = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_CDROM_RAW_READ,
            &info as *const RawReadInfo as *const u8,
            std::mem::size_of::<RawReadInfo>() as u32,
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(unsafe { GetLastError() });
    }
    let whole = count as usize * PCM_SECTOR as usize;
    if returned as usize != whole {
        return Err(0);
    }
    Ok(buffer)
}

#[cfg(windows)]
fn read_chunk(handle: isize, lba: i32, count: u32) -> Result<Vec<u8>, u32> {
    if count > 1 {
        if let Ok(data) = read_sectors(handle, lba, count) {
            return Ok(data);
        }
    }
    let mut all = Vec::new();
    for offset in 0..count {
        all.extend(read_sectors(handle, lba + offset as i32, 1)?);
    }
    Ok(all)
}

#[cfg(windows)]
fn write_span(handle: isize, span: &AudioSpan, path: &Path) -> Result<(), String> {
    use std::io::{Seek, SeekFrom, Write};
    let mut file = std::fs::File::create(path).map_err(|err| err.to_string())?;
    file.write_all(&wav_header(0))
        .map_err(|err| err.to_string())?;
    let mut written: u32 = 0;
    let mut lba = span.start_lba;
    while lba < span.end_lba {
        let count = ((span.end_lba - lba) as u32).min(20).max(1);
        let data = read_chunk(handle, lba, count).map_err(|code| {
            format!(
                "Could not read track {} (Windows error {code}).",
                span.number
            )
        })?;
        let sectors = (data.len() / PCM_SECTOR as usize) as i32;
        if sectors <= 0 {
            return Err(format!("Could not read track {}.", span.number));
        }
        file.write_all(&data).map_err(|err| err.to_string())?;
        written += data.len() as u32;
        lba += sectors;
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|err| err.to_string())?;
    file.write_all(&wav_header(written))
        .map_err(|err| err.to_string())?;
    Ok(())
}

#[cfg(windows)]
fn cdrom_letters() -> Vec<char> {
    let mut letters = Vec::new();
    for letter in 'A'..='Z' {
        let mut root: Vec<u16> = format!(r"{letter}:\").encode_utf16().collect();
        root.push(0);
        if unsafe { GetDriveTypeW(root.as_ptr()) } == DRIVE_CDROM {
            letters.push(letter);
        }
    }
    letters
}

#[cfg(windows)]
fn device_number(path: &str) -> Option<u32> {
    let handle = open_drive(path).ok()?;
    let mut info = StorageDeviceNumber {
        device_type: 0,
        device_number: 0,
        partition_number: 0,
    };
    let mut returned = 0u32;
    let ok = unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_STORAGE_GET_DEVICE_NUMBER,
            std::ptr::null(),
            0,
            &mut info as *mut StorageDeviceNumber as *mut u8,
            std::mem::size_of::<StorageDeviceNumber>() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(info.device_number)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::process::Command;

    use super::*;

    fn job(minutes: i64, size: u64) -> Job {
        Job {
            title: "Track".into(),
            path: "a.mp3".into(),
            duration_ms: minutes * 60 * 1000,
            size,
        }
    }

    #[test]
    fn windows_drive_json_accepts_one_drive_or_a_list() {
        let one = drives_from_windows_json(r#"{"Drive":"e:","DeviceID":"\\\\.\\CDROM0","Name":"HL-DT-ST","MediaType":"DVD Writer"}"#).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].device, "E:");
        assert_eq!(one[0].label, "HL-DT-ST · DVD Writer");
        let many = drives_from_windows_json(r#"[{"Drive":"D:"},{"DeviceID":"F:"}]"#).unwrap();
        assert_eq!(
            many.iter()
                .map(|drive| drive.device.as_str())
                .collect::<Vec<_>>(),
            ["D:", "F:"]
        );
        assert!(drives_from_windows_json("null").unwrap().is_empty());
        assert!(
            drives_from_windows_json(r#"{"DeviceID":"\\\\.\\CDROM0","Name":"HL-DT-ST"}"#)
                .unwrap()
                .iter()
                .any(|drive| drive.device == "CDROM0")
        );
        assert_eq!(
            windows_burn_target("CDROM0").as_deref(),
            Some(r"\\.\CDROM0")
        );
    }

    #[test]
    fn a_cd_is_not_written_as_a_dvd() {
        assert_eq!(media_family("Media current: CD-R\n"), "cd");
        assert_eq!(media_family("Media current: DVD+R\n"), "dvd");
        assert!(media_mismatch("dvd", "cd").unwrap().contains("Data CD"));
        assert!(media_mismatch("audio", "dvd").unwrap().contains("Data DVD"));
        assert!(media_mismatch("cd", "cd").is_none());
    }

    #[test]
    fn windows_console_text_reads_utf16() {
        let wide: Vec<u8> = "{}"
            .encode_utf16()
            .flat_map(|unit| unit.to_le_bytes())
            .collect();
        assert_eq!(console_text(&wide), "{}");
        let mut bom = vec![0xFF, 0xFE];
        bom.extend(wide);
        assert_eq!(console_text(&bom), "{}");
        assert_eq!(
            console_text("{\"Drive\":\"G:\"}".as_bytes()).contains("G:"),
            true
        );
    }

    #[test]
    fn windows_burn_target_uses_the_drive_path() {
        assert_eq!(windows_burn_target("E:").as_deref(), Some(r"\\.\E:"));
        assert_eq!(burn_target("/dev/sr0"), "/dev/sr0");
    }

    #[test]
    fn xorriso_reason_skips_the_abort_wrapper() {
        let text = "FAILURE : Blanking failed\nxorriso : aborting : -abort_on 'FAILURE' encountered 'FAILURE'\n";
        assert_eq!(xorriso_reason(text), "FAILURE : Blanking failed");
    }

    #[test]
    fn disc_errors_keep_the_whole_tool_log() {
        let text = "FAILURE : Blanking failed\nxorriso : aborting : -abort_on 'FAILURE' encountered 'FAILURE'\nlibburn : SCSI error on write\n";
        let message = full_failure(text);
        assert!(message.starts_with("FAILURE : Blanking failed"));
        assert!(message.contains("libburn : SCSI error on write"));
        assert!(message.contains("aborting"));
    }

    #[test]
    fn a_blank_disc_is_not_treated_as_written() {
        assert!(matches!(
            classify_medium("Media status : is blank\n", true),
            Ok(Medium::Blank)
        ));
        assert!(matches!(
            classify_medium("Media status : is written , is closed\n", true),
            Ok(Medium::Written)
        ));
        assert!(classify_medium("No medium found in drive\n", false).is_err());
    }

    #[test]
    fn cdda_table_counts_only_track_rows() {
        let text =
            "track length\n  1.    100 [00:01.00]  0\n  2.    100 [00:01.00]  100\nTOTAL  200\n";
        assert_eq!(cdda_tracks(text), 2);
    }

    #[test]
    fn audio_cd_and_data_discs_have_different_limits() {
        assert!(capacity_error("audio", &[job(70, 9_000_000_000)]).is_none());
        assert!(capacity_error("audio", &[job(90, 1)])
            .unwrap()
            .contains("80 minutes"));
        assert!(capacity_error("cd", &[job(1, 500_000_000)]).is_none());
        assert!(capacity_error("cd", &[job(1, 800_000_000)])
            .unwrap()
            .contains("data CD"));
        assert!(capacity_error("dvd", &[job(1, 4_000_000_000)]).is_none());
        assert!(capacity_error("dvd", &[job(1, 5_000_000_000)])
            .unwrap()
            .contains("data DVD"));
    }

    fn track(number: u8, control: u8, minute: u8, second: u8, frame: u8) -> TocTrack {
        TocTrack {
            number,
            control,
            minute,
            second,
            frame,
        }
    }

    #[test]
    fn audio_cd_burn_uses_cdrskin_not_xorriso_audio() {
        let wav = PathBuf::from("/tmp/orfeus-burn/00.wav");
        let blank = cdrskin_args("/dev/sr0", Medium::Blank, &[wav.clone()]);
        assert_eq!(
            blank,
            [
                "gracetime=0",
                "dev=/dev/sr0",
                "-v",
                "-tao",
                "-audio",
                "-pad",
                "/tmp/orfeus-burn/00.wav",
            ]
        );
        assert!(!blank.iter().any(|arg| arg == "-outdev" || arg == "-commit"));
        let written = cdrskin_args("/dev/sr0", Medium::Written, &[wav]);
        assert!(written.iter().any(|arg| arg == "blank=as_needed"));
        assert!(blank_failure("Blanking failed. Media is not erasable"));
    }

    #[test]
    fn pcm_padding_meets_a_four_second_sector_boundary() {
        assert_eq!(padded_pcm_len(0), 300 * 2352);
        assert_eq!(padded_pcm_len(2352), 300 * 2352);
        assert_eq!(padded_pcm_len(300 * 2352), 300 * 2352);
        assert_eq!(padded_pcm_len(300 * 2352 + 1), 301 * 2352);
        let dir = std::env::temp_dir().join(format!("orfeus-pad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let pcm = dir.join("short.pcm");
        std::fs::write(&pcm, [1u8, 2, 3, 4]).unwrap();
        pad_pcm_file(&pcm).unwrap();
        assert_eq!(std::fs::metadata(&pcm).unwrap().len(), 300 * 2352);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn toc_keeps_audio_tracks_and_skips_data_tracks() {
        let spans = audio_spans(&[
            track(1, 0, 0, 2, 0),
            track(2, 0x04, 3, 0, 0),
            track(3, 0, 4, 0, 0),
            track(0xAA, 0, 5, 0, 0),
        ]);
        assert_eq!(spans.len(), 2);
        assert_eq!(spans[0].number, 1);
        assert_eq!(spans[0].start_lba, 0);
        assert_eq!(spans[0].end_lba, msf_to_lba(3, 0, 0));
        assert_eq!(spans[1].number, 3);
        assert_eq!(spans[1].start_lba, msf_to_lba(4, 0, 0));
        assert_eq!(spans[1].end_lba, msf_to_lba(5, 0, 0));
        let header = wav_header(2352);
        assert_eq!(&header[0..4], b"RIFF");
        assert_eq!(&header[8..12], b"WAVE");
        assert_eq!(u32::from_le_bytes(header[40..44].try_into().unwrap()), 2352);
    }

    #[test]
    fn xorriso_rejects_audio_and_cdrskin_accepts_the_wav() {
        let dir = std::env::temp_dir().join(format!("orfeus-audio-probe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let wav = dir.join("00.wav");
        let mut bytes = wav_header(2352).to_vec();
        bytes.extend(std::iter::repeat(0u8).take(2352));
        std::fs::write(&wav, bytes).unwrap();
        let target = format!("stdio:{}", dir.join("out.iso").display());
        let xorriso = Command::new("xorriso")
            .args(["-outdev", &target, "-padding", "0", "-audio"])
            .arg(&wav)
            .arg("-commit")
            .output();
        if let Ok(output) = xorriso {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            assert!(!output.status.success());
            assert!(text.contains("Not a known command"));
            assert!(text.contains("-audio"));
        }
        let image = dir.join("audio.cd");
        let cdrskin = Command::new("cdrskin")
            .arg("--allow_emulated_drives")
            .args(cdrskin_args(
                &format!("stdio:{}", image.display()),
                Medium::Blank,
                &[wav],
            ))
            .output();
        if let Ok(output) = cdrskin {
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            assert!(text.contains("audio bytes"), "{text}");
            assert!(!text.to_lowercase().contains("not a known command"));
            assert!(!text.contains("Option -audio not supported"));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}

fn disc_name(title: &str, index: usize) -> String {
    let clean: String = title
        .chars()
        .map(|char| {
            if char.is_ascii_alphanumeric() || char == ' ' || char == '-' {
                char
            } else {
                ' '
            }
        })
        .collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean: String = clean.chars().take(60).collect();
    if clean.is_empty() {
        format!("{index:02} Track")
    } else {
        format!("{index:02} {clean}")
    }
}
