import { useLibrary } from "@/stores/library"

export function trackIdsForPaths(paths: string[]) {
  const tracks = useLibrary.getState().tracks
  const byPath = new Map(tracks.map((track) => [normalizePath(track.path), track.id]))
  const ids: string[] = []
  for (const path of paths) {
    const id = byPath.get(normalizePath(path))
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function rememberDir(key: string, path: string, setDir: (path: string) => void) {
  localStorage.setItem(key, path)
  setDir(path)
}

function normalizePath(path: string) {
  return path.replace(/\\/g, "/").toLowerCase()
}
