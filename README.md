# Orfeus

Orfeus is a desktop music player for the files you already have. It stays on your computer: the library, covers, lyrics, and listening history live in a local database, and playback goes through the system audio device.

Version **1.8.1**. The interface is in English.

## What it does

- Import songs or a whole folder into one or more libraries. The first library keeps a library icon. Extra libraries can be marked as music or a podcast.
- Play the visible list in order, or keep the queue on the current track. Those two choices sit on the left of the playback bar. Speed, crossfade, and volume sit on the right, with the transport centered between them. Changing the queue choice takes effect during the song that is already playing.
- Change speed to 0.5×, 1×, 1.2×, 1.5×, and 2×, and play backward at −1.2× and −1.5×.
- Edit a track’s title, artist, album, volume, lyrics, and cover. A cover can be pasted with Ctrl+V, dropped on the artwork, or chosen from a file. Search can fill the cover, lyrics, and timing from MusicBrainz, Cover Art Archive, iTunes, and LRCLIB. A searched image is kept only after you save it on a track or a playlist, and the same picture is stored once.
- Build playlists, pin a favorite to the top of the sidebar, and set playback to stop, repeat the track, or repeat the playlist.
- Extract several library tracks as one zip, or extract a playlist as `01.Track name.mp3` into a folder you choose. The folder is remembered. Extraction starts when you press Extract.
- Import a playlist from an `.orfeus` package.
- **Downloads** (menu item): paste a **YouTube** or **Spotify** link only. Save audio as a 320 kbps MP3. For YouTube you can keep the video and choose resolution. For Spotify, tracks, playlists, and albums are supported; playlists/albums also create a matching playlist in Orfeus with the imported tracks. Artist/title metadata is written into the file tags. While a job runs you can pause/resume, cancel the queue, skip the current playlist/album item, and retry a skipped or failed item.
- Match the app background to the cover of the track that is playing (toggle next to the list/cards layout controls). Dropping an image on the Covers page saves it without forcing a background change.
- Open a stage with the cover, a spectrum, and timed lyrics by clicking the cover in the playback bar. The corner shows the playlist or the library the song came from.
- Keep listening history by day, month, and year, with the time written on each bar.
- Burn an audio CD for a CD player, a data CD, or a data DVD. An audio CD needs `ffmpeg`. On Linux it also needs `cdrskin`. On Windows the audio CD is written by Windows itself. A data CD or DVD needs `xorriso`. A blank disc is written as it is. A disc that already has data is erased only when the drive can do that, and the message names the real failure.
- Read an audio CD or the music files on a data CD or DVD into the library and open a playlist for that disc. On Linux an audio CD needs `cdparanoia`. On Windows the audio CD is read directly. A data disc is opened with `udisksctl` on Linux when it is not already mounted. `ffmpeg` stores the ripped tracks as FLAC when it is available.
- Select one or many library tracks and move them to Trash. In Trash, restore or permanently delete selected tracks, restore everything, or empty the Trash after confirmation.

## Usage, copyright, and responsibility

Orfeus is software for managing and playing **local** music files. The MIT license covers the Orfeus program itself (see `LICENSE`). It does **not** grant rights to any music, artwork, lyrics, or other third-party content.

- You are responsible for complying with copyright and related laws in your country.
- Use Downloads only for material you own, have licensed, or are otherwise allowed to copy for personal use.
- Reading public metadata (for example Spotify page titles) is not a license to download protected audio.
- Orfeus does not host, sell, or redistribute copyrighted music. The authors do not encourage piracy.
- Optional tools installed with the app (Python, FFmpeg, xorriso, WebView2) remain under their own licenses; you use them at your own risk.
- The software is provided “as is,” without warranty of any kind.

If you are a rights holder and believe content handling in this project needs attention, open an issue on the project repository with details.

## Stack

| Layer | Pieces |
| --- | --- |
| Desktop shell | Tauri 2. Windows uses WebView2. Linux uses WebKitGTK. |
| Interface | React 19, TypeScript, Vite 7, Tailwind CSS 4, Zustand |
| Audio | Rust, cpal, Symphonia (MP3, FLAC, Ogg Vorbis, WAV, AAC, ALAC), rustfft |
| Library | SQLite through rusqlite, tags through lofty |
| Downloads | Local Python helper (`pytubefix`), FFmpeg; Spotify metadata via public embed pages, audio matched on YouTube |
| Other | reqwest for cover and lyric lookup, zip for packages and multi-track export, souvlaki for system media controls |

## Run from source

Each block has a copy button in the preview and on GitHub.

```bash
npm install
```

```bash
npm run tauri dev
```

`npm run tauri dev` opens the desktop window and the Rust audio engine. The Vite page alone is only a preview and cannot play your files.

## Linux

Orfeus installs for the current user. The launcher is `~/.local/bin/orfeus`.

On CachyOS or Arch, install the libraries used to build and the tools used by Downloads:

```bash
sudo pacman -S --needed webkit2gtk-4.1 gtk3 pkg-config file openssl python ffmpeg xorriso libburn cdparanoia udisks2
```

Build the AppImage and install it:

```bash
./scripts/install-linux.sh
```

The launcher sets `APPIMAGE_EXTRACT_AND_RUN`, so the app starts without FUSE. Orfeus then appears in the app menu.

On CachyOS, this installs the native release binary instead of the AppImage:

```bash
./scripts/cachyos.sh
```

Burning a data CD or DVD needs `xorriso`. An audio CD needs `ffmpeg` and `cdrskin` (`libburn`). Listing the drive needs `lsblk`. A blank disc is left alone. A written disc is erased only when it can be rewritten. Reading an audio CD needs `cdparanoia`. Reading music files from a data disc needs `udisks2` when the disc is not already mounted. The tracks are added to the library under a new playlist.

### Uninstall on Linux

Close Orfeus first.

```bash
./scripts/uninstall-linux.sh
```

That removes the launcher, the AppImage under `~/.local/lib/orfeu`, the desktop entry, and the icons. Your music files stay where they are. Playlists, covers, lyrics, and the database stay in `~/.local/share/app.orfeus.desktop`.

Remove the program and that library data together:

```bash
./scripts/uninstall-linux.sh --data
```

The same launcher files can be removed by hand:

```bash
rm -f ~/.local/bin/orfeus
rm -rf ~/.local/lib/orfeus
rm -f ~/.local/share/applications/orfeus.desktop
rm -f ~/.local/share/icons/hicolor/256x256/apps/orfeus.png
rm -f ~/.local/share/icons/hicolor/128x128/apps/orfeus.png
rm -f ~/.local/share/icons/hicolor/32x32/apps/orfeus.png
update-desktop-database ~/.local/share/applications
gtk-update-icon-cache -f ~/.local/share/icons/hicolor
```

## Windows

Orfeus runs on Windows 10 and Windows 11, 64-bit (x86_64). It does not run on 32-bit Windows or on Windows ARM. The installed app uses WebView2. The setup wizard downloads WebView2 when it is missing.

To build the installer, use a 64-bit Windows 10 or Windows 11 machine with:

1. [Node.js](https://nodejs.org/) LTS, which includes npm.
2. [Rust](https://rustup.rs/). Open a new terminal after installing so `cargo` is on the PATH.
3. Visual Studio Build Tools with the Desktop development with C++ workload.

From the project folder in PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

```powershell
.\scripts\install-windows.ps1
```

The script installs the npm packages and builds the setup wizard:

```text
src-tauri\target\release\bundle\nsis\Orfeus_1.8.1_x64-setup.exe
```

The file name follows `version` in `src-tauri/tauri.conf.json`. If Orfeus is already installed, the wizard finds that install (the app id is `app.orfeus.desktop`) and replaces it with this version. Library files stay in the app data folder. The wizard asks you to accept the terms, then whether to install for you or for everyone, then checks this PC. It installs Python, FFmpeg, and xorriso only when they are missing, and adds them to the user PATH. WebView2 is downloaded when Windows does not already have it. The setup is unsigned: if SmartScreen appears, choose More info, then Run anyway. The setup icon and the uninstall icon are the Orfeus icon.

Downloads need Python (`py`, `python`, or `python3`) and `ffmpeg` on the PATH. Only YouTube and Spotify links are accepted. A data CD or DVD needs `xorriso`. An audio CD needs `ffmpeg`; Windows writes it with its own disc burner and reads an audio CD directly. The drive list uses Windows PowerShell. A blank disc is left alone. A written disc is erased only when it can be rewritten. A data disc that is already mounted contributes its music files, and the tracks are added to the library under a new playlist.

### Uninstall on Windows

Close Orfeus. In Settings, open Apps, find Orfeus, and choose Uninstall. From the project folder, the same uninstall can be started with:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
```

```powershell
.\scripts\uninstall-windows.ps1
```

That removes the program, the Start menu shortcut, and the Installed apps entry. Music files are left alone. The library data stays in `%APPDATA%\app.orfeus.desktop`, usually `C:\Users\<you>\AppData\Roaming\app.orfeus.desktop`.

Remove the program and that data together:

```powershell
.\scripts\uninstall-windows.ps1 -Data
```

## Background

The default background is the painting *Orpheus and Eurydice* by Peter Paul Rubens (1577–1640), painted in 1636–1638 (bundled as a compressed WebP).

Orfeus is released under the MIT license. See `LICENSE`.
