mod audio;
mod covers;
mod db;
mod disc;
mod download_url;
mod export;
mod library;
mod media;
mod models;
mod package;
mod search;
mod stats;
mod tags;
mod util;
mod youtube;

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::Connection;
use tauri::Manager;

use audio::AudioEngine;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub audio: AudioEngine,
    pub data_dir: PathBuf,
}

fn setup_app(app: &mut tauri::App) -> Result<(), String> {
    quiet_selection_warning();
    let data_dir = app.path().app_data_dir().map_err(|err| err.to_string())?;
    std::fs::create_dir_all(data_dir.join("covers")).map_err(|err| err.to_string())?;
    std::fs::create_dir_all(data_dir.join("owned")).map_err(|err| err.to_string())?;
    std::fs::create_dir_all(data_dir.join("playlist-covers")).map_err(|err| err.to_string())?;
    let db = db::open(&data_dir.join("library.db"))?;
    let audio = AudioEngine::start(app.handle().clone());
    app.manage(AppState {
        db: Mutex::new(db),
        audio,
        data_dir,
    });
    media::start(app.handle().clone());
    let handle = app.handle().clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(60));
        let Some(state) = handle.try_state::<AppState>() else {
            continue;
        };
        if let Err(err) = library::refresh_watched(&handle, &state) {
            eprintln!("orfeus folders: {err}");
        }
    });
    Ok(())
}

fn quiet_selection_warning() {
    #[cfg(target_os = "linux")]
    glib::log_set_default_handler(|domain, level, message| {
        let domain = domain.unwrap_or("");
        if domain == "Gdk" && message.contains("Error writing selection data") {
            return;
        }
        let name = match level {
            glib::LogLevel::Error => "ERROR",
            glib::LogLevel::Critical => "CRITICAL",
            glib::LogLevel::Warning => "WARNING",
            glib::LogLevel::Message => "MESSAGE",
            glib::LogLevel::Info => "INFO",
            glib::LogLevel::Debug => "DEBUG",
        };
        eprintln!("{domain}-{name}: {message}");
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| setup_app(app).map_err(|err| std::io::Error::other(err).into()))
        .invoke_handler(tauri::generate_handler![
            library::list_tracks,
            library::get_track,
            library::import_paths,
            library::import_folder,
            library::list_watched,
            library::rescan_folders,
            library::unwatch_folder,
            library::set_watch_recursive,
            library::update_track,
            library::reorder_tracks,
            covers::read_image,
            covers::list_covers,
            library::delete_cover,
            covers::stage_cover,
            covers::keep_image,
            library::delete_track,
            library::delete_tracks,
            library::list_trash,
            library::restore_track,
            library::restore_tracks,
            library::purge_track,
            library::purge_tracks,
            library::list_shelves,
            library::create_shelf,
            library::update_shelf,
            library::delete_shelf,
            library::list_playlists,
            library::create_playlist,
            library::save_playlist,
            library::delete_playlist,
            library::add_to_playlist,
            library::remove_from_playlist,
            library::move_playlist_track,
            stats::record_listen,
            stats::list_listens,
            stats::clear_listens,
            stats::clear_all_listens,
            search::search_metadata,
            search::fetch_cover,
            export::export_tracks,
            export::extract_playlist,
            export::reveal_path,
            export::ensure_folder,
            package::export_package,
            package::import_package,
            youtube::youtube_defaults,
            youtube::youtube_probe,
            youtube::youtube_download,
            youtube::youtube_clear_download_signal,
            youtube::youtube_skip,
            youtube::youtube_pause_download,
            youtube::youtube_cancel,
            youtube::youtube_reveal,
            disc::list_drives,
            disc::burn_disc,
            disc::read_disc,
            audio::play,
            audio::retarget,
            audio::pause,
            audio::resume,
            audio::toggle,
            audio::seek,
            audio::set_rate,
            audio::set_loop,
            audio::set_crossfade,
            audio::set_volume,
            audio::set_track_gain,
            audio::next,
            audio::previous,
            audio::stop,
            audio::set_spectrum_enabled,
            audio::playback_state,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Orfeus");
}
