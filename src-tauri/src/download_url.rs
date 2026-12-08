use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DownloadSource {
    Youtube,
    Spotify,
}

/// Canonicalize and allowlist YouTube / Spotify links only.
pub fn check_download_url(raw: &str) -> Result<(DownloadSource, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Paste a YouTube or Spotify link.".into());
    }
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("That link is not a valid YouTube or Spotify URL.".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("spotify:") {
        return canonicalize_spotify_uri(trimmed);
    }
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Paste a full YouTube or Spotify link.".into());
    }
    if lower.starts_with("http://") {
        return Err("Use an https link.".into());
    }
    let without_scheme = &trimmed[8..];
    let (authority, path_query) = split_once_any(without_scheme, &['/', '?', '#']).unwrap_or((without_scheme, ""));
    if authority.contains('@') {
        return Err("That link is not a valid YouTube or Spotify URL.".into());
    }
    let host = authority
        .split(':')
        .next()
        .unwrap_or(authority)
        .trim()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty() || looks_like_ip(&host) {
        return Err("That link is not a valid YouTube or Spotify URL.".into());
    }
    if authority.contains(':') {
        let port = authority.rsplit_once(':').map(|(_, p)| p).unwrap_or("");
        if port != "443" {
            return Err("That link is not a valid YouTube or Spotify URL.".into());
        }
    }
    let path = path_query.split(['?', '#']).next().unwrap_or("");
    let query = path_query
        .split('#')
        .next()
        .unwrap_or("")
        .split_once('?')
        .map(|(_, q)| q)
        .unwrap_or("");

    if host == "open.spotify.com" {
        return canonicalize_spotify_https(path);
    }
    if is_youtube_host(&host) {
        return canonicalize_youtube(&host, path, query);
    }
    Err("That link is not from YouTube or Spotify.".into())
}

fn canonicalize_spotify_uri(raw: &str) -> Result<(DownloadSource, String), String> {
    let parts: Vec<&str> = raw.split(':').collect();
    if parts.len() != 3 || !parts[0].eq_ignore_ascii_case("spotify") {
        return Err("That link is not a valid Spotify track, playlist, or album.".into());
    }
    let kind = parts[1].to_ascii_lowercase();
    let id = parts[2];
    if !matches!(kind.as_str(), "track" | "album" | "playlist") || !is_spotify_id(id) {
        return Err("That link is not a valid Spotify track, playlist, or album.".into());
    }
    Ok((
        DownloadSource::Spotify,
        format!("https://open.spotify.com/{kind}/{id}"),
    ))
}

fn canonicalize_spotify_https(path: &str) -> Result<(DownloadSource, String), String> {
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let (kind, id) = match segments.as_slice() {
        [kind, id] => (*kind, *id),
        [locale, kind, id] if is_spotify_locale(locale) => (*kind, *id),
        _ => return Err("That link is not a valid Spotify track, playlist, or album.".into()),
    };
    let kind = kind.to_ascii_lowercase();
    if !matches!(kind.as_str(), "track" | "album" | "playlist") || !is_spotify_id(id) {
        return Err("That link is not a valid Spotify track, playlist, or album.".into());
    }
    Ok((
        DownloadSource::Spotify,
        format!("https://open.spotify.com/{kind}/{id}"),
    ))
}

fn canonicalize_youtube(
    host: &str,
    path: &str,
    query: &str,
) -> Result<(DownloadSource, String), String> {
    let params = parse_query(query);
    if host == "youtu.be" {
        let id = path.trim_matches('/').split('/').next().unwrap_or("");
        if !is_youtube_video_id(id) {
            return Err("That link is not a valid YouTube video.".into());
        }
        return Ok((
            DownloadSource::Youtube,
            format!("https://www.youtube.com/watch?v={id}"),
        ));
    }
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match segments.as_slice() {
        ["watch"] => {
            let id = params.get("v").map(String::as_str).unwrap_or("");
            if !is_youtube_video_id(id) {
                return Err("That link is not a valid YouTube video.".into());
            }
            let mut out = format!("https://www.youtube.com/watch?v={id}");
            if let Some(list) = params.get("list").filter(|value| is_youtube_list_id(value)) {
                out.push_str("&list=");
                out.push_str(list);
            }
            Ok((DownloadSource::Youtube, out))
        }
        ["playlist"] => {
            let list = params.get("list").map(String::as_str).unwrap_or("");
            if !is_youtube_list_id(list) {
                return Err("That link is not a valid YouTube playlist.".into());
            }
            Ok((
                DownloadSource::Youtube,
                format!("https://www.youtube.com/playlist?list={list}"),
            ))
        }
        ["shorts", id] | ["live", id] if is_youtube_video_id(id) => Ok((
            DownloadSource::Youtube,
            format!("https://www.youtube.com/watch?v={id}"),
        )),
        ["embed", id]
            if is_youtube_video_id(id)
                && (host == "www.youtube.com"
                    || host == "youtube.com"
                    || host == "youtube-nocookie.com"
                    || host == "www.youtube-nocookie.com") =>
        {
            Ok((
                DownloadSource::Youtube,
                format!("https://www.youtube.com/watch?v={id}"),
            ))
        }
        _ => Err("That link is not a valid YouTube video or playlist.".into()),
    }
}

fn is_youtube_host(host: &str) -> bool {
    matches!(
        host,
        "youtube.com"
            | "www.youtube.com"
            | "m.youtube.com"
            | "music.youtube.com"
            | "youtu.be"
            | "youtube-nocookie.com"
            | "www.youtube-nocookie.com"
    )
}

fn is_spotify_locale(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("intl-") else {
        return false;
    };
    let mut parts = rest.split('-');
    let lang = parts.next().unwrap_or("");
    let region = parts.next();
    if parts.next().is_some() {
        return false;
    }
    (2..=3).contains(&lang.len())
        && lang.chars().all(|c| c.is_ascii_lowercase())
        && region
            .map(|part| part.len() == 2 && part.chars().all(|c| c.is_ascii_lowercase()))
            .unwrap_or(true)
}

fn is_spotify_id(value: &str) -> bool {
    value.len() == 22 && value.chars().all(|c| c.is_ascii_alphanumeric())
}

fn is_youtube_video_id(value: &str) -> bool {
    value.len() == 11
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn is_youtube_list_id(value: &str) -> bool {
    let len = value.len();
    (2..=64).contains(&len)
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn parse_query(query: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key.is_empty() {
            continue;
        }
        map.insert(key.to_string(), value.to_string());
    }
    map
}

fn split_once_any<'a>(value: &'a str, seps: &[char]) -> Option<(&'a str, &'a str)> {
    let index = value.find(seps)?;
    Some((&value[..index], &value[index..]))
}

fn looks_like_ip(host: &str) -> bool {
    if host.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return true;
    }
    host.contains(':')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_youtube_and_spotify() {
        assert!(check_download_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ").is_ok());
        assert!(check_download_url("https://youtu.be/dQw4w9WgXcQ").is_ok());
        assert!(check_download_url("https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl").is_ok());
        assert!(check_download_url("spotify:track:11dFghVXANMlKmJXsNCbNl").is_ok());
    }

    #[test]
    fn rejects_other_hosts() {
        assert!(check_download_url("https://evil.test/?next=youtube.com/watch?v=dQw4w9WgXcQ").is_err());
        assert!(check_download_url("http://www.youtube.com/watch?v=dQw4w9WgXcQ").is_err());
        assert!(check_download_url("https://example.com/track/11dFghVXANMlKmJXsNCbNl").is_err());
    }
}
