export type DownloadSource = "youtube" | "spotify"

export function checkDownloadUrl(raw: string): { source: DownloadSource; url: string } | { error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { error: "Paste a YouTube or Spotify link." }
  if (trimmed.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(trimmed)) {
    return { error: "That link is not a valid YouTube or Spotify URL." }
  }
  const lower = trimmed.toLowerCase()
  if (lower.startsWith("spotify:")) {
    const parts = trimmed.split(":")
    if (parts.length !== 3) return { error: "That link is not a valid Spotify track, playlist, or album." }
    const kind = parts[1]?.toLowerCase() ?? ""
    const id = parts[2] ?? ""
    if (!["track", "album", "playlist"].includes(kind) || !isSpotifyId(id)) {
      return { error: "That link is not a valid Spotify track, playlist, or album." }
    }
    return { source: "spotify", url: `https://open.spotify.com/${kind}/${id}` }
  }
  if (!lower.startsWith("https://") && !lower.startsWith("http://")) {
    return { error: "Paste a full YouTube or Spotify link." }
  }
  if (lower.startsWith("http://")) return { error: "Use an https link." }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { error: "That link is not a valid YouTube or Spotify URL." }
  }
  if (parsed.username || parsed.password) {
    return { error: "That link is not a valid YouTube or Spotify URL." }
  }
  if (parsed.port && parsed.port !== "443") {
    return { error: "That link is not a valid YouTube or Spotify URL." }
  }
  const host = parsed.hostname.replace(/\.$/, "").toLowerCase()
  if (!host || looksLikeIp(host)) {
    return { error: "That link is not a valid YouTube or Spotify URL." }
  }
  if (host === "open.spotify.com") {
    const segments = parsed.pathname.split("/").filter(Boolean)
    let kind = ""
    let id = ""
    if (segments.length === 2) {
      ;[kind, id] = segments
    } else if (segments.length === 3 && isSpotifyLocale(segments[0] ?? "")) {
      ;[, kind, id] = segments
    } else {
      return { error: "That link is not a valid Spotify track, playlist, or album." }
    }
    kind = kind.toLowerCase()
    if (!["track", "album", "playlist"].includes(kind) || !isSpotifyId(id)) {
      return { error: "That link is not a valid Spotify track, playlist, or album." }
    }
    return { source: "spotify", url: `https://open.spotify.com/${kind}/${id}` }
  }
  if (!isYoutubeHost(host)) {
    return { error: "That link is not from YouTube or Spotify." }
  }
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0] ?? ""
    if (!isYoutubeVideoId(id)) return { error: "That link is not a valid YouTube video." }
    return { source: "youtube", url: `https://www.youtube.com/watch?v=${id}` }
  }
  const segments = parsed.pathname.split("/").filter(Boolean)
  if (segments[0] === "watch") {
    const id = parsed.searchParams.get("v") ?? ""
    if (!isYoutubeVideoId(id)) return { error: "That link is not a valid YouTube video." }
    let url = `https://www.youtube.com/watch?v=${id}`
    const list = parsed.searchParams.get("list") ?? ""
    if (list && isYoutubeListId(list)) url += `&list=${list}`
    return { source: "youtube", url }
  }
  if (segments[0] === "playlist") {
    const list = parsed.searchParams.get("list") ?? ""
    if (!isYoutubeListId(list)) return { error: "That link is not a valid YouTube playlist." }
    return { source: "youtube", url: `https://www.youtube.com/playlist?list=${list}` }
  }
  if ((segments[0] === "shorts" || segments[0] === "live") && isYoutubeVideoId(segments[1] ?? "")) {
    return { source: "youtube", url: `https://www.youtube.com/watch?v=${segments[1]}` }
  }
  if (
    segments[0] === "embed" &&
    isYoutubeVideoId(segments[1] ?? "") &&
    (host === "www.youtube.com" || host === "youtube.com" || host === "youtube-nocookie.com" || host === "www.youtube-nocookie.com")
  ) {
    return { source: "youtube", url: `https://www.youtube.com/watch?v=${segments[1]}` }
  }
  return { error: "That link is not a valid YouTube video or playlist." }
}

export function isSpotifyLink(value: string) {
  const checked = checkDownloadUrl(value)
  return "source" in checked && checked.source === "spotify"
}

function isYoutubeHost(host: string) {
  return (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtu.be" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  )
}

function isSpotifyLocale(value: string) {
  const match = /^intl-([a-z]{2,3})(?:-([a-z]{2}))?$/i.exec(value)
  return Boolean(match)
}

function isSpotifyId(value: string) {
  return /^[A-Za-z0-9]{22}$/.test(value)
}

function isYoutubeVideoId(value: string) {
  return /^[A-Za-z0-9_-]{11}$/.test(value)
}

function isYoutubeListId(value: string) {
  return /^[A-Za-z0-9_-]{2,64}$/.test(value)
}

function looksLikeIp(host: string) {
  return /^[\d.]+$/.test(host) || host.includes(":")
}
