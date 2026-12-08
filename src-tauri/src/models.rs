use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpticalDrive {
    pub device: String,
    pub label: String,
    pub size: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackDto {
    pub id: String,
    pub path: String,
    pub storage: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub cover_path: Option<String>,
    pub lyrics: String,
    pub synced_lyrics: String,
    #[serde(default)]
    pub lyric_alts: Vec<LyricAlt>,
    pub gain: f32,
    pub missing: bool,
    pub added_at: i64,
    pub shelf_id: String,
    pub size_bytes: u64,
    pub has_lyrics: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDto {
    pub id: String,
    pub name: String,
    pub cover_path: Option<String>,
    #[serde(default)]
    pub background_path: Option<String>,
    pub loop_mode: String,
    pub created_at: i64,
    pub favorite: bool,
    pub track_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub lyrics: String,
    #[serde(default)]
    pub synced_lyrics: Option<String>,
    #[serde(default)]
    pub lyric_alts: Option<Vec<LyricAlt>>,
    #[serde(default)]
    pub gain: Option<f32>,
    #[serde(default)]
    pub cover_source: Option<String>,
    #[serde(default)]
    pub clear_cover: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavePlaylist {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub loop_mode: Option<String>,
    #[serde(default)]
    pub cover_source: Option<String>,
    #[serde(default)]
    pub clear_cover: bool,
    #[serde(default)]
    pub background_source: Option<String>,
    #[serde(default)]
    pub clear_background: bool,
    #[serde(default)]
    pub track_ids: Option<Vec<String>>,
    #[serde(default)]
    pub favorite: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricAlt {
    pub label: String,
    pub lyrics: String,
    #[serde(default)]
    pub synced_lyrics: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub release_type: String,
    pub cover_url: Option<String>,
    pub lyrics: Option<String>,
    pub synced_lyrics: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricOption {
    pub label: String,
    pub lyrics: Option<String>,
    pub synced_lyrics: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldLookup {
    pub field: String,
    pub outcome: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchReport {
    pub hits: Vec<SearchHit>,
    pub lookups: Vec<FieldLookup>,
    pub lyric_options: Vec<LyricOption>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueTrack {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub cover_path: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayRequest {
    pub tracks: Vec<QueueTrack>,
    pub start_index: usize,
    #[serde(default)]
    pub loop_mode: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: usize,
    pub skipped: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub exported: usize,
    pub errors: Vec<String>,
    pub dest_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchedFolder {
    pub path: String,
    pub recursive: bool,
    pub shelf_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfDto {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverHolder {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverDto {
    pub path: String,
    pub uses: u32,
    pub label: String,
    pub added_at: i64,
    pub holders: Vec<CoverHolder>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordListen {
    pub track_id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub cover_path: Option<String>,
    pub seconds: f64,
    #[serde(default)]
    pub play_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenDto {
    pub id: i64,
    pub track_id: String,
    pub title: String,
    pub artist: String,
    pub cover_path: Option<String>,
    pub played_at: i64,
    pub seconds: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub track_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub cover_path: Option<String>,
    pub position: f64,
    pub duration: f64,
    pub playing: bool,
    pub rate: f32,
    pub loop_mode: String,
    pub index: usize,
    pub queue_length: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackageTrack {
    pub file: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub lyrics: String,
    #[serde(default)]
    pub synced_lyrics: String,
    pub cover: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackagePlaylist {
    pub name: String,
    pub cover: Option<String>,
    pub loop_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PackageManifest {
    pub format: String,
    pub version: u32,
    pub playlist: PackagePlaylist,
    pub tracks: Vec<PackageTrack>,
}
