#!/usr/bin/env python3
"""Download from YouTube or Spotify links and write an audio file."""

import argparse
import json
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path


def emit(payload):
    print(json.dumps(payload), flush=True)


def fail(message):
    emit({"event": "error", "message": message or "The download failed."})
    raise SystemExit(1)


def require_ffmpeg():
    if shutil.which("ffmpeg") is None:
        fail("ffmpeg was not found. Install ffmpeg and try again.")


NEXT_DATA_RE = re.compile(r'<script id="__NEXT_DATA__"[^>]*>([^<]+)</script>')
YOUTUBE_VIDEO_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_LIST_RE = re.compile(r"^[A-Za-z0-9_-]{2,64}$")
SPOTIFY_ID_RE = re.compile(r"^[A-Za-z0-9]{22}$")
SPOTIFY_LOCALE_RE = re.compile(r"^intl-[a-z]{2,3}(?:-[a-z]{2})?$", re.IGNORECASE)


def check_download_url(raw):
    trimmed = (raw or "").strip()
    if not trimmed:
        fail("Paste a YouTube or Spotify link.")
    if len(trimmed) > 2048 or any(ch.isspace() or ord(ch) < 32 for ch in trimmed):
        fail("That link is not a valid YouTube or Spotify URL.")
    lower = trimmed.lower()
    if lower.startswith("spotify:"):
        parts = trimmed.split(":")
        if len(parts) != 3:
            fail("That link is not a valid Spotify track, playlist, or album.")
        kind = parts[1].lower()
        item_id = parts[2]
        if kind not in ("track", "album", "playlist") or not SPOTIFY_ID_RE.fullmatch(item_id):
            fail("That link is not a valid Spotify track, playlist, or album.")
        return "spotify", f"https://open.spotify.com/{kind}/{item_id}"
    if not (lower.startswith("https://") or lower.startswith("http://")):
        fail("Paste a full YouTube or Spotify link.")
    if lower.startswith("http://"):
        fail("Use an https link.")
    parsed = urllib.parse.urlparse(trimmed)
    if parsed.username or parsed.password:
        fail("That link is not a valid YouTube or Spotify URL.")
    if parsed.port not in (None, 443):
        fail("That link is not a valid YouTube or Spotify URL.")
    host = (parsed.hostname or "").rstrip(".").lower()
    if not host or looks_like_ip(host):
        fail("That link is not a valid YouTube or Spotify URL.")
    path = parsed.path or ""
    query = urllib.parse.parse_qs(parsed.query, keep_blank_values=False)
    if host == "open.spotify.com":
        segments = [part for part in path.split("/") if part]
        if len(segments) == 2:
            kind, item_id = segments
        elif len(segments) == 3 and SPOTIFY_LOCALE_RE.fullmatch(segments[0] or ""):
            kind, item_id = segments[1], segments[2]
        else:
            fail("That link is not a valid Spotify track, playlist, or album.")
        kind = kind.lower()
        if kind not in ("track", "album", "playlist") or not SPOTIFY_ID_RE.fullmatch(item_id):
            fail("That link is not a valid Spotify track, playlist, or album.")
        return "spotify", f"https://open.spotify.com/{kind}/{item_id}"
    if host in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
        "youtube-nocookie.com",
        "www.youtube-nocookie.com",
    }:
        return "youtube", canonicalize_youtube(host, path, query)
    fail("That link is not from YouTube or Spotify.")


def canonicalize_youtube(host, path, query):
    segments = [part for part in path.split("/") if part]
    if host == "youtu.be":
        video_id = segments[0] if segments else ""
        if not YOUTUBE_VIDEO_RE.fullmatch(video_id):
            fail("That link is not a valid YouTube video.")
        return f"https://www.youtube.com/watch?v={video_id}"
    if segments[:1] == ["watch"]:
        video_id = (query.get("v") or [""])[0]
        if not YOUTUBE_VIDEO_RE.fullmatch(video_id):
            fail("That link is not a valid YouTube video.")
        out = f"https://www.youtube.com/watch?v={video_id}"
        playlist = (query.get("list") or [""])[0]
        if playlist and YOUTUBE_LIST_RE.fullmatch(playlist):
            out += f"&list={playlist}"
        return out
    if segments[:1] == ["playlist"]:
        playlist = (query.get("list") or [""])[0]
        if not YOUTUBE_LIST_RE.fullmatch(playlist):
            fail("That link is not a valid YouTube playlist.")
        return f"https://www.youtube.com/playlist?list={playlist}"
    if len(segments) == 2 and segments[0] in ("shorts", "live") and YOUTUBE_VIDEO_RE.fullmatch(segments[1]):
        return f"https://www.youtube.com/watch?v={segments[1]}"
    if (
        len(segments) == 2
        and segments[0] == "embed"
        and YOUTUBE_VIDEO_RE.fullmatch(segments[1])
        and host in {"www.youtube.com", "youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"}
    ):
        return f"https://www.youtube.com/watch?v={segments[1]}"
    fail("That link is not a valid YouTube video or playlist.")


def looks_like_ip(host):
    if all(ch.isdigit() or ch == "." for ch in host):
        return True
    return ":" in host


def detect_source(url):
    source, _canonical = check_download_url(url)
    return source


def spotify_match(url):
    source, canonical = check_download_url(url)
    if source != "spotify":
        fail("That link is not a valid Spotify track, playlist, or album.")
    kind, item_id = canonical.rsplit("/", 2)[-2:]
    return kind, item_id


def json_get(root, path):
    node = root
    for key in path:
        if not isinstance(node, dict):
            return None
        node = node.get(key)
    return node


def spotify_fetch_embed(kind, item_id):
    base = "https://open.spotify.com/embed"
    parsed = (
        f"{base}/track/{item_id}"
        if kind == "track"
        else f"{base}/album/{item_id}"
        if kind == "album"
        else f"{base}/playlist/{item_id}"
    )
    request = urllib.request.Request(parsed, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=20) as response:
        text = response.read().decode("utf-8", errors="replace")
    match = NEXT_DATA_RE.search(text)
    if not match:
        fail("Could not read data from this Spotify link.")
    try:
        payload = json.loads(match.group(1))
    except json.JSONDecodeError:
        fail("Spotify data returned an invalid payload.")
    entity = (
        json_get(payload, ("props", "pageProps", "state", "data", "entity"))
        or json_get(payload, ("props", "pageProps", "data", "entity"))
        or json_get(payload, ("props", "pageProps", "entity"))
    )
    if not isinstance(entity, dict):
        fail("Could not parse this Spotify link.")
    return entity


def spotify_track_url(track_id):
    return f"https://open.spotify.com/track/{track_id}"


def spotify_artists(entity):
    artists_raw = entity.get("artists")
    if isinstance(artists_raw, list):
        names = [clean_artist(a.get("name") or "") for a in artists_raw if isinstance(a, dict)]
        joined = ", ".join(name for name in names if name).strip()
        if joined:
            return joined
    return clean_artist(entity.get("subtitle") or "")


def spotify_track_meta(url):
    kind, item_id = spotify_match(url)
    if kind != "track":
        fail("This Spotify link is not a track.")
    entity = spotify_fetch_embed("track", item_id)
    title = (entity.get("name") or entity.get("title") or "Untitled").strip()
    artists = spotify_artists(entity)
    album_raw = entity.get("album")
    album = ""
    if isinstance(album_raw, dict):
        album = str(album_raw.get("name") or "").strip()
    elif isinstance(album_raw, str):
        album = album_raw.strip()
    duration = int(entity.get("duration") or 0)
    return {
        "id": item_id,
        "title": title or "Untitled",
        "author": artists,
        "album": album,
        "length": duration // 1000 if duration > 999 else duration,
        "url": spotify_track_url(item_id),
    }


def spotify_playlist_entries(url):
    kind, item_id = spotify_match(url)
    if kind == "track":
        track = spotify_track_meta(url)
        return "track", track["title"], [dict(track, index=0)]
    if kind not in ("playlist", "album"):
        fail("Paste a Spotify track, playlist, or album link.")
    entity = spotify_fetch_embed(kind, item_id)
    title = (entity.get("name") or entity.get("title") or kind.title()).strip()
    rows = entity.get("trackList")
    if not isinstance(rows, list) or not rows:
        fail("This Spotify list has no downloadable tracks.")
    entries = []
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        uri = str(row.get("uri") or "")
        if not uri.startswith("spotify:track:"):
            continue
        track_id = uri.split(":")[-1]
        entries.append(
            {
                "index": index,
                "title": (row.get("title") or row.get("name") or "Untitled").strip(),
                "author": spotify_artists(row),
                "url": spotify_track_url(track_id),
                "length": int(row.get("duration") or 0) // 1000,
            }
        )
    if not entries:
        fail("This Spotify list has no downloadable tracks.")
    return kind, title or "Spotify list", entries


def youtube_candidate_from_spotify(title, artists):
    query = f"{title} {artists} audio".strip()
    from pytubefix import Search

    search = Search(query)
    results = list(search.videos or [])
    if not results:
        fail("No matching audio was found on YouTube for this Spotify track.")
    return results[0]


def safe_name(title):
    cleaned = []
    for char in title or "":
        if char.isalnum() or char in " -_":
            cleaned.append(char)
        else:
            cleaned.append(" ")
    name = " ".join("".join(cleaned).split()).strip()[:80]
    return name or "track"


def clean_artist(name):
    text = " ".join(str(name or "").split()).strip()
    lowered = text.lower()
    for suffix in (" - topic", "- topic", " – topic", " — topic"):
        if lowered.endswith(suffix):
            text = text[: -len(suffix)].strip(" -–—")
            break
    return text


def unique_path(path):
    if not path.exists():
        return path
    stem = path.stem
    suffix = path.suffix
    number = 2
    while True:
        candidate = path.with_name(f"{stem} {number}{suffix}")
        if not candidate.exists():
            return candidate
        number += 1


def height_of(stream):
    resolution = getattr(stream, "resolution", None) or ""
    digits = "".join(char for char in str(resolution) if char.isdigit())
    return int(digits) if digits else 0


def abr_of(stream):
    raw = getattr(stream, "abr", None) or "0"
    digits = "".join(char for char in str(raw) if char.isdigit())
    return int(digits) if digits else 0


def progressive_mp4(yt):
    streams = list(yt.streams.filter(progressive=True, file_extension="mp4"))
    return sorted(streams, key=lambda stream: (height_of(stream), stream.filesize or 0))


def adaptive_video(yt):
    streams = list(yt.streams.filter(adaptive=True, only_video=True, file_extension="mp4"))
    return sorted(streams, key=lambda stream: (height_of(stream), stream.filesize or 0))


def audio_streams(yt):
    return list(yt.streams.filter(only_audio=True))


def best_audio(yt):
    streams = audio_streams(yt)
    if not streams:
        return None
    return max(streams, key=lambda stream: (abr_of(stream), stream.filesize or 0))


def resolution_list(yt):
    found = {}
    for stream in progressive_mp4(yt):
        height = height_of(stream)
        if height <= 0:
            continue
        found[height] = {"height": height, "progressive": True, "label": f"{height}p"}
    for stream in adaptive_video(yt):
        height = height_of(stream)
        if height <= 0 or height in found:
            continue
        found[height] = {"height": height, "progressive": False, "label": f"{height}p"}
    return [found[height] for height in sorted(found)]


def open_video(url, on_progress):
    from pytubefix import YouTube

    return YouTube(url, on_progress_callback=on_progress)


def playlist_url(url):
    lowered = url.lower()
    if "youtu.be/" in lowered:
        return False
    if "/playlist" in lowered:
        return True
    return "list=" in lowered and "watch?" not in lowered


def probe(url):
    require_ffmpeg()
    source, url = check_download_url(url)
    if source == "spotify":
        kind, title, entries = spotify_playlist_entries(url)
        if kind == "track":
            track = entries[0]
            candidate = youtube_candidate_from_spotify(track["title"], track["author"])
            resolutions = resolution_list(candidate)
            if not resolutions:
                resolutions = [{"height": 360, "progressive": True, "label": "360p"}]
            emit(
                {
                    "event": "probe",
                    "kind": "video",
                    "title": track["title"],
                    "author": track["author"],
                    "length": int(track["length"] or 0),
                    "resolutions": resolutions,
                    "entries": [],
                }
            )
            return
        emit(
            {
                "event": "probe",
                "kind": "playlist",
                "title": title,
                "author": "Spotify",
                "length": 0,
                "resolutions": [],
                "entries": entries,
            }
        )
        return
    if playlist_url(url):
        probe_playlist(url)
        return
    video = open_video(url, lambda *_args: None)
    resolutions = resolution_list(video)
    if not resolutions:
        fail("This video has no downloadable stream.")
    emit(
        {
            "event": "probe",
            "kind": "video",
            "title": video.title or "Untitled",
            "author": video.author or "",
            "length": int(video.length or 0),
            "resolutions": resolutions,
            "entries": [],
        }
    )


def probe_playlist(url):
    from pytubefix import Playlist

    playlist = Playlist(url)
    entries = []
    for index, video in enumerate(playlist.videos):
        try:
            entries.append(
                {
                    "index": index,
                    "title": video.title or "Untitled",
                    "author": video.author or "",
                    "url": video.watch_url,
                    "length": int(video.length or 0),
                }
            )
        except Exception:
            continue
    if not entries:
        fail("This playlist has no videos that can be downloaded.")
    emit(
        {
            "event": "probe",
            "kind": "playlist",
            "title": playlist.title or "Playlist",
            "author": "",
            "length": 0,
            "resolutions": [],
            "entries": entries,
        }
    )


class Span:
    def __init__(self, start, width):
        self.start = start
        self.width = width

    def __call__(self, stream, _chunk, bytes_remaining):
        total = stream.filesize or getattr(stream, "filesize_approx", None) or 0
        done = 0 if total <= 0 else max(0, total - bytes_remaining) / total
        percent = min(100, self.start + done * self.width)
        emit(
            {
                "event": "progress",
                "phase": "download",
                "percent": round(percent, 1),
                "label": "Downloading",
            }
        )


def download_stream(stream, folder, filename):
    folder.mkdir(parents=True, exist_ok=True)
    saved = stream.download(output_path=str(folder), filename=filename)
    return Path(saved)


def run_ffmpeg(args):
    hidden = {"creationflags": 0x08000000} if sys.platform == "win32" else {}
    return subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        capture_output=True,
        text=True,
        **hidden,
    )


def ffmpeg_error(proc, fallback):
    lines = [line.strip() for line in (proc.stderr or "").splitlines() if line.strip()]
    return lines[-1] if lines else fallback


def fetch_thumbnail(video, folder):
    url = (getattr(video, "thumbnail_url", None) or "").strip()
    if not url:
        video_id = (getattr(video, "video_id", None) or "").strip()
        if video_id:
            url = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    if not url:
        return None
    dest = folder / "thumb"
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=20) as response:
            data = response.read()
        if len(data) < 32:
            return None
        dest.write_bytes(data)
    except Exception:
        return None
    return dest


def encode_mp3(source, dest):
    emit({"event": "progress", "phase": "convert", "percent": 0, "label": "Converting to audio"})
    encoded = run_ffmpeg(
        [
            "-i",
            str(source),
            "-vn",
            "-map",
            "0:a:0",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "320k",
            str(dest),
        ]
    )
    if encoded.returncode != 0 or not dest.is_file():
        dest.unlink(missing_ok=True)
        fail(ffmpeg_error(encoded, "Could not convert the audio to mp3."))
    emit({"event": "progress", "phase": "convert", "percent": 100, "label": "Converting to audio"})


def mux(video, audio, dest):
    emit({"event": "progress", "phase": "convert", "percent": 0, "label": "Preparing the video"})
    merged = run_ffmpeg(
        [
            "-i",
            str(video),
            "-i",
            str(audio),
            "-c",
            "copy",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            str(dest),
        ]
    )
    if merged.returncode != 0 or not dest.is_file():
        fail(ffmpeg_error(merged, "Could not prepare the video file."))
    emit({"event": "progress", "phase": "convert", "percent": 100, "label": "Preparing the video"})


def stream_at(streams, height):
    matches = [stream for stream in streams if height_of(stream) == height]
    if not matches:
        return None
    return max(matches, key=lambda stream: stream.filesize or 0)


def download(args, on_progress):
    require_ffmpeg()
    audio_dir = Path(args.audio_dir)
    video_dir = Path(args.video_dir)
    work = Path(args.work_dir)
    audio_dir.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    source, download_url = check_download_url(args.url)
    args.url = download_url
    original_title = ""
    original_author = ""
    original_album = ""
    video = None
    if source == "spotify":
        track = spotify_track_meta(download_url)
        original_title = track["title"]
        original_author = track["author"]
        original_album = track.get("album") or ""
        picked = youtube_candidate_from_spotify(original_title, original_author)
        try:
            picked.register_on_progress_callback(on_progress)
        except Exception:
            pass
        video = picked
    else:
        video = open_video(args.url, on_progress)
    title = safe_name((original_title or video.title or "track").strip())
    author = clean_artist(original_author or video.author or "")
    thumb = fetch_thumbnail(video, work) if args.cover == "yes" else None
    keep = args.keep == "yes"
    audio = best_audio(video)
    if audio is None:
        fail("This video has no audio stream.")
    kept = None
    audio_source = None

    if keep:
        if not str(args.resolution).isdigit():
            fail("Choose a resolution for the video you want to keep.")
        height = int(args.resolution)
        video_dir.mkdir(parents=True, exist_ok=True)
        progressive = stream_at(progressive_mp4(video), height)
        if progressive is not None:
            on_progress.use(0, 60)
            emit({"event": "progress", "phase": "download", "percent": 0, "label": "Downloading"})
            saved = download_stream(progressive, work, f"{title}.mp4")
            kept = unique_path(video_dir / f"{title}.mp4")
            shutil.move(str(saved), kept)
        else:
            chosen = stream_at(adaptive_video(video), height)
            if chosen is None:
                fail("That resolution is no longer available.")
            on_progress.use(0, 60)
            emit({"event": "progress", "phase": "download", "percent": 0, "label": "Downloading"})
            video_part = download_stream(chosen, work, "video.mp4")
            on_progress.use(60, 40)
            audio_source = download_stream(audio, work, f"audio.{audio.subtype or 'webm'}")
            kept = unique_path(video_dir / f"{title}.mp4")
            mux(video_part, audio_source, kept)
        if audio_source is None:
            on_progress.use(60, 40)
            audio_source = download_stream(audio, work, f"audio.{audio.subtype or 'webm'}")
    else:
        on_progress.use(0, 100)
        emit({"event": "progress", "phase": "download", "percent": 0, "label": "Downloading"})
        audio_source = download_stream(audio, work, f"audio.{audio.subtype or 'webm'}")

    if audio_source is None or not audio_source.is_file():
        fail("The audio stream was not saved.")
    audio_path = unique_path(audio_dir / f"{title}.mp3")
    encode_mp3(audio_source, audio_path)
    emit(
        {
            "event": "done",
            "audioPath": str(audio_path),
            "videoPath": str(kept) if kept is not None else None,
            "title": original_title or video.title or title,
            "author": author,
            "album": original_album,
            "thumbPath": str(thumb) if thumb is not None else "",
        }
    )


class ProgressSwitch:
    def __init__(self):
        self.span = Span(0, 100)

    def use(self, start, width):
        self.span = Span(start, width)

    def __call__(self, stream, chunk, bytes_remaining):
        self.span(stream, chunk, bytes_remaining)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="cmd", required=True)
    look = commands.add_parser("probe")
    look.add_argument("--url", required=True)
    save = commands.add_parser("download")
    save.add_argument("--url", required=True)
    save.add_argument("--audio-dir", required=True)
    save.add_argument("--video-dir", required=True)
    save.add_argument("--work-dir", required=True)
    save.add_argument("--keep", choices=["yes", "no"], required=True)
    save.add_argument("--resolution", default="")
    save.add_argument("--cover", choices=["yes", "no"], required=True)
    args = parser.parse_args()
    if args.cmd == "probe":
        probe(args.url.strip())
        return
    download(args, ProgressSwitch())


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc) or "The download failed.")
