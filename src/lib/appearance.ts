import { useEffect, useState } from "react"
import { localCoverUrl } from "@/lib/media"

export const builtinBackgroundId = "builtin:rubens"
export const builtinBackground = "/images/Orpheus_and_Eurydice_by_Peter_Paul_Rubens.webp"
export const appIconPath = "/favicon.svg"

const backgroundKey = "orfeus-background"
const favoritesKey = "orfeus-image-favorites"
const followPlayingKey = "orfeus-follow-playing-cover"
export const appearanceEvent = "orfeus-appearance"

export function readBackground() {
  return localStorage.getItem(backgroundKey) || builtinBackgroundId
}

export function writeBackground(path: string) {
  localStorage.setItem(backgroundKey, path || builtinBackgroundId)
  window.dispatchEvent(new Event(appearanceEvent))
}

export function isBuiltinBackground(path: string | null | undefined) {
  return !path || path === builtinBackgroundId
}

export function isAppIcon(path: string | null | undefined) {
  return path === appIconPath
}

export function publicAsset(path: string | null | undefined) {
  if (!path) return null
  if (path === builtinBackgroundId) return builtinBackground
  if (path.startsWith("/images/") || path.startsWith("/favicon")) return path
  return null
}

export function imageSource(path: string | null | undefined) {
  if (!path) return builtinBackground
  return publicAsset(path) || (path.startsWith("data:") || path.startsWith("blob:") || path.startsWith("http://") || path.startsWith("https://") || path.startsWith("asset:") ? path : null) || localCoverUrl(path) || builtinBackground
}

export function readFavorites() {
  try {
    const raw = JSON.parse(localStorage.getItem(favoritesKey) ?? "[]") as unknown
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string" && item.length > 0) : []
  } catch {
    return []
  }
}

export function toggleFavorite(path: string) {
  const current = readFavorites()
  const next = current.includes(path) ? current.filter((item) => item !== path) : [path, ...current]
  localStorage.setItem(favoritesKey, JSON.stringify(next))
  window.dispatchEvent(new Event(appearanceEvent))
  return next.includes(path)
}

export function forgetFavorite(path: string) {
  const next = readFavorites().filter((item) => item !== path)
  if (next.length === readFavorites().length) return
  localStorage.setItem(favoritesKey, JSON.stringify(next))
  window.dispatchEvent(new Event(appearanceEvent))
}

export function readFollowPlayingCover() {
  return localStorage.getItem(followPlayingKey) === "yes"
}

export function writeFollowPlayingCover(on: boolean) {
  localStorage.setItem(followPlayingKey, on ? "yes" : "no")
  window.dispatchEvent(new Event(appearanceEvent))
}

export function useAppearance() {
  const [background, setBackground] = useState(readBackground)
  const [favorites, setFavorites] = useState(readFavorites)
  const [followPlayingCover, setFollowPlayingCover] = useState(readFollowPlayingCover)
  useEffect(() => {
    const sync = () => {
      setBackground(readBackground())
      setFavorites(readFavorites())
      setFollowPlayingCover(readFollowPlayingCover())
    }
    window.addEventListener(appearanceEvent, sync)
    return () => window.removeEventListener(appearanceEvent, sync)
  }, [])
  return { background, favorites, followPlayingCover }
}
