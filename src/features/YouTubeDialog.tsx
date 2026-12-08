import { listen } from "@tauri-apps/api/event"
import { open as chooseDirectory } from "@tauri-apps/plugin-dialog"
import { Pause, Play, RotateCcw, Search, SkipForward, Square, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { CubeLoader } from "@/components/kit/CubeLoader"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { FolderRow } from "@/features/downloads/FolderRow"
import { rememberDir, trackIdsForPaths } from "@/features/downloads/paths"
import * as api from "@/lib/api"
import { checkDownloadUrl, isSpotifyLink } from "@/lib/download-url"
import { formatClock } from "@/lib/format"
import type { YoutubeEntry, YoutubeProbe, YoutubeProgress } from "@/lib/types"
import { cn, message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"

const audioKey = "orfeus-youtube-audio-dir"
const videoKey = "orfeus-youtube-video-dir"
const thumbKey = "orfeus-youtube-thumbs"

type QueueRow = YoutubeEntry & { included: boolean; status: string }
type DownloadControl = "none" | "skip" | "pause" | "cancel"

export function YouTubeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [url, setUrl] = useState("")
  const [keep, setKeep] = useState(false)
  const [thumbs, setThumbs] = useState(() => localStorage.getItem(thumbKey) !== "no")
  const [resolution, setResolution] = useState<number | null>(null)
  const [details, setDetails] = useState<YoutubeProbe | null>(null)
  const [probedUrl, setProbedUrl] = useState("")
  const [audioDir, setAudioDir] = useState(() => localStorage.getItem(audioKey) ?? "")
  const [videoDir, setVideoDir] = useState(() => localStorage.getItem(videoKey) ?? "")
  const [progress, setProgress] = useState<YoutubeProgress | null>(null)
  const progressRef = useRef<YoutubeProgress | null>(null)
  const [busy, setBusy] = useState<"lookup" | "download" | null>(null)
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState("")
  const [rows, setRows] = useState<QueueRow[]>([])
  const activeRef = useRef<number | null>(null)
  const controlRef = useRef<DownloadControl>("none")
  const resumeRef = useRef<(() => void) | null>(null)
  const retryQueueRef = useRef<number[]>([])
  const completedRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    if (!open || !api.desktop()) return
    if (audioDir && videoDir) return
    let cancelled = false
    void api.youtubeDefaults().then((defaults) => {
      if (cancelled) return
      if (!audioDir) rememberDir(audioKey, defaults.audioDir, setAudioDir)
      if (!videoDir) rememberDir(videoKey, defaults.videoDir, setVideoDir)
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [open, audioDir, videoDir])

  useEffect(() => {
    if (!open || !api.desktop()) return
    let unlisten: (() => void) | undefined
    let disposed = false
    void listen<YoutubeProgress>("youtube://progress", (event) => {
      const next = event.payload
      const previous = progressRef.current
      const phaseChanged = !previous || previous.phase !== next.phase || previous.label !== next.label
      const jumped = !previous || Math.abs(next.percent - previous.percent) >= 1
      if (!phaseChanged && !jumped) return
      progressRef.current = next
      setProgress(next)
      const active = activeRef.current
      if (active != null) {
        const label = next.phase === "download" ? `Downloading ${Math.round(next.percent)}%` : next.label
        setRows((current) => {
          const index = current.findIndex((row) => row.index === active)
          if (index < 0 || current[index].status === label) return current
          const nextRows = current.slice()
          nextRows[index] = { ...current[index], status: label }
          return nextRows
        })
      }
    })
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [open])

  async function chooseDir(title: string, current: string, key: string, setDir: (path: string) => void) {
    const ready = current && api.desktop() ? await api.ensureFolder(current).catch(() => "") : current
    const picked = await chooseDirectory({ directory: true, title, defaultPath: ready || undefined })
    if (typeof picked !== "string") return
    rememberDir(key, picked, setDir)
  }

  async function probeLink(target: string) {
    const next = await api.youtubeProbe(target)
    const nextResolution = next.kind === "playlist" ? 360 : next.resolutions[0]?.height ?? null
    const nextRows =
      next.kind === "playlist" ? next.entries.map((entry) => ({ ...entry, included: true, status: "Queued" as const })) : []
    setUrl(target)
    setDetails(next)
    setProbedUrl(target)
    setResolution(nextResolution)
    setRows(nextRows)
    return { details: next, resolution: nextResolution, rows: nextRows }
  }

  async function lookUp() {
    setError("")
    setDetails(null)
    setResolution(null)
    const checked = checkDownloadUrl(url)
    if ("error" in checked) {
      setError(checked.error)
      return
    }
    setBusy("lookup")
    try {
      await probeLink(checked.url)
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(null)
    }
  }

  function markRow(index: number, status: string) {
    setRows((current) => current.map((row) => (row.index === index ? { ...row, status } : row)))
  }

  function markRemaining(fromIndex: number, status: string) {
    setRows((current) =>
      current.map((row) => (row.index >= fromIndex && (row.status === "Queued" || row.status === "Paused" || row.status === "Downloading") ? { ...row, status } : row)),
    )
  }

  function rowStatus(row: QueueRow) {
    return row.included ? row.status : "Skipped"
  }

  function canRetry(row: QueueRow) {
    const status = rowStatus(row)
    return status === "Skipped" || status === "Failed" || status === "Cancelled"
  }

  function retryRow(index: number) {
    setRows((current) => current.map((row) => (row.index === index ? { ...row, included: true, status: "Queued" } : row)))
    completedRef.current.delete(index)
    if (busy === "download" && !retryQueueRef.current.includes(index) && activeRef.current !== index) {
      retryQueueRef.current.push(index)
    }
  }

  function waitForResume() {
    return new Promise<void>((resolve) => {
      resumeRef.current = resolve
    })
  }

  function clearResumeWait() {
    const resume = resumeRef.current
    resumeRef.current = null
    resume?.()
  }

  function currentControl(): DownloadControl {
    return controlRef.current
  }

  function setControl(next: DownloadControl) {
    controlRef.current = next
  }

  async function requestSkip() {
    if (busy !== "download" || paused) return
    setControl("skip")
    if (activeRef.current != null) await api.youtubeSkip()
  }

  async function requestPause() {
    if (busy !== "download" || paused) return
    setControl("pause")
    setPaused(true)
    setProgress({ phase: "prepare", percent: 0, label: "Paused" })
    if (activeRef.current != null) await api.youtubePauseDownload()
  }

  function requestResume() {
    if (busy !== "download" || !paused) return
    if (currentControl() === "cancel") return
    setControl("none")
    setPaused(false)
    setProgress({ phase: "prepare", percent: 0, label: "Resuming" })
    clearResumeWait()
  }

  async function requestCancel() {
    if (busy !== "download") return
    setControl("cancel")
    setPaused(false)
    setProgress({ phase: "prepare", percent: 0, label: "Cancelling" })
    clearResumeWait()
    if (activeRef.current != null) await api.youtubeCancel()
  }

  async function saveOne(target: string, title: string, chosenResolution: number | null) {
    const saved = await api.youtubeDownload({
      url: target,
      audioDir,
      videoDir,
      keepVideo: keep,
      resolution: keep ? chosenResolution : null,
      downloadThumb: thumbs,
    })
    setProgress({ phase: "library", percent: 100, label: "Adding to the library" })
    await api.importPaths([saved.audioPath], false, false)
    return {
      title: saved.title.trim() || title,
      audioPath: saved.audioPath,
    }
  }

  async function download() {
    const checked = checkDownloadUrl(url)
    if ("error" in checked) {
      setError(checked.error)
      return
    }
    if (!audioDir) {
      setError("Choose a folder for the audio.")
      return
    }
    setError("")
    setControl("none")
    setPaused(false)
    setBusy("download")
    retryQueueRef.current = []
    completedRef.current = new Set()
    const savedItems: { title: string; audioPath: string }[] = []
    try {
      await api.youtubeClearDownloadSignal()
      setProgress({ phase: "prepare", percent: 0, label: "Looking up the link" })
      let activeDetails = details
      let activeRows = rows
      let chosenResolution = resolution
      let activeUrl = probedUrl
      if (activeUrl !== checked.url || !activeDetails) {
        const probed = await probeLink(checked.url)
        activeDetails = probed.details
        activeRows = probed.rows
        chosenResolution = probed.resolution
        activeUrl = checked.url
      }
      if (keep && chosenResolution == null) {
        setError("Choose a resolution for the video you want to keep.")
        return
      }
      const playlist = activeDetails.kind === "playlist" && activeRows.length > 0
      const included = new Set(activeRows.filter((row) => row.included).map((row) => row.index))
      if (playlist && included.size === 0) {
        setError("Choose at least one item.")
        return
      }
      setProgress({ phase: "prepare", percent: 0, label: "Preparing the downloader" })
      const queue = playlist
        ? activeRows
        : [{ index: 0, title: activeDetails.title ?? "Track", author: "", url: activeUrl, length: 0, included: true, status: "Queued" }]
      const byIndex = new Map(queue.map((row) => [row.index, row]))
      let cancelled = false

      async function processRow(row: QueueRow) {
        if (completedRef.current.has(row.index)) return
        while (currentControl() === "pause") {
          markRow(row.index, "Paused")
          setProgress({ phase: "prepare", percent: 0, label: "Paused" })
          await waitForResume()
        }
        if (currentControl() === "cancel") {
          cancelled = true
          markRow(row.index, "Cancelled")
          return
        }
        let finished = false
        while (!finished) {
          activeRef.current = row.index
          markRow(row.index, "Downloading")
          try {
            const saved = await saveOne(row.url, row.title, chosenResolution)
            savedItems.push(saved)
            markRow(row.index, "Done")
            completedRef.current.add(row.index)
            finished = true
          } catch (reason) {
            const text = message(reason)
            if (text === "Skipped.") {
              markRow(row.index, "Skipped")
              if (currentControl() === "skip") setControl("none")
              finished = true
              continue
            }
            if (text === "Paused.") {
              markRow(row.index, "Paused")
              setControl("pause")
              setPaused(true)
              setProgress({ phase: "prepare", percent: 0, label: "Paused" })
              await waitForResume()
              if (currentControl() === "cancel") {
                markRow(row.index, "Cancelled")
                cancelled = true
                finished = true
              }
              continue
            }
            if (text === "Cancelled.") {
              markRow(row.index, "Cancelled")
              cancelled = true
              finished = true
              continue
            }
            markRow(row.index, "Failed")
            setError(text)
            finished = true
          } finally {
            activeRef.current = null
          }
        }
      }

      async function drainRetries() {
        while (!cancelled) {
          const index = retryQueueRef.current.shift()
          if (index == null) return
          const row = byIndex.get(index)
          if (!row || completedRef.current.has(index)) continue
          await processRow(row)
        }
      }

      for (const row of queue) {
        if (cancelled || currentControl() === "cancel") {
          cancelled = true
          if (playlist && !completedRef.current.has(row.index)) {
            markRow(row.index, included.has(row.index) ? "Cancelled" : "Skipped")
          }
          continue
        }
        if (playlist && row.status === "Done") {
          completedRef.current.add(row.index)
          continue
        }
        if (playlist && !included.has(row.index)) {
          markRow(row.index, "Skipped")
          continue
        }
        await processRow(row)
        if (cancelled && playlist) markRemaining(row.index + 1, "Cancelled")
        if (cancelled) break
        await drainRetries()
      }
      if (!cancelled) await drainRetries()
      if (savedItems.length) {
        await useLibrary.getState().refresh()
        let notice =
          savedItems.length === 1
            ? `${savedItems[0].title} is in the library.`
            : `${savedItems.length} tracks are in the library.`
        if (playlist && isSpotifyLink(activeUrl)) {
          const trackIds = trackIdsForPaths(savedItems.map((item) => item.audioPath))
          if (trackIds.length) {
            setProgress({ phase: "library", percent: 100, label: "Creating playlist" })
            const created = await api.createPlaylist((activeDetails.title || "Spotify playlist").trim() || "Spotify playlist")
            await api.addToPlaylist(created.id, trackIds)
            await useLibrary.getState().refresh()
            useLibrary.setState({ view: { kind: "playlist", id: created.id } })
            notice =
              trackIds.length === 1
                ? `Playlist “${created.name}” created with 1 track.`
                : `Playlist “${created.name}” created with ${trackIds.length} tracks.`
          }
        } else if (cancelled) {
          notice =
            savedItems.length === 1
              ? `${savedItems[0].title} was saved before cancel.`
              : `${savedItems.length} tracks were saved before cancel.`
        }
        useLibrary.setState({ notice })
      }
      progressRef.current = null
      setProgress(null)
      if (!playlist && savedItems.length && !cancelled) onOpenChange(false)
    } catch (reason) {
      setError(message(reason))
      progressRef.current = null
      setProgress(null)
    } finally {
      activeRef.current = null
      setControl("none")
      setPaused(false)
      clearResumeWait()
      setBusy(null)
    }
  }

  const running = busy != null
  const sameVideo = details != null && probedUrl === url.trim()
  const percent = !progress ? 0 : progress.phase === "download" ? Math.max(0, Math.min(100, progress.percent)) : progress.phase === "prepare" ? 12 : 100

  const playlist = sameVideo && details.kind === "playlist"

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !running && onOpenChange(next)}>
        <DialogContent
          className="panel-solid w-[min(42rem,calc(100%-2rem))] outline-none focus:outline-none"
          onPointerDownOutside={(event) => running && event.preventDefault()}
          onEscapeKeyDown={(event) => running && event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Downloads</DialogTitle>
          </DialogHeader>
          <div data-wheel-scroll="" className="max-h-[min(36rem,calc(100vh-8rem))] space-y-4 overflow-auto pr-1">
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (!running) void lookUp()
              }}
            >
              <div className="relative min-w-0 flex-1">
                <Input
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="Paste a YouTube or Spotify link"
                  disabled={running}
                  maxLength={400}
                  aria-label="Download link"
                  className="border-[#3a3a3a] bg-[#1c1c1c] pr-11 shadow-none ring-0 outline-none focus-visible:border-white focus-visible:ring-0"
                />
                {url && !running ? (
                  <button type="button" className="absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center" aria-label="Clear link" onClick={() => setUrl("")}>
                    <X className="size-4" />
                  </button>
                ) : null}
              </div>
              <Button type="submit" variant="outline" disabled={running || !url.trim()}>
                {busy === "lookup" ? <CubeLoader size={22} label="Looking up" /> : <Search className="size-4" />}
                {busy === "lookup" ? "Looking up…" : "Look up"}
              </Button>
            </form>
            {sameVideo ? (
              <div>
                <p className="truncate text-base">{details.title}</p>
                <p className="text-sm text-muted-foreground">
                  {playlist
                    ? `${rows.length} items`
                    : [details.author, details.length > 0 ? formatClock(details.length) : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
            ) : null}
            {playlist ? (
              <div className="overflow-hidden rounded-lg border border-[#3a3a3a]">
                <div className="flex items-center justify-between border-b border-[#3a3a3a] px-3 py-2">
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 cursor-pointer"
                      checked={rows.every((row) => row.included)}
                      disabled={running}
                      onChange={(event) => setRows((current) => current.map((row) => ({ ...row, included: event.target.checked, status: event.target.checked && row.status === "Skipped" ? "Queued" : row.status })))}
                    />
                    All
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== "download" || paused}
                    onClick={() => void requestSkip()}
                  >
                    <SkipForward className="size-4" />
                    Skip
                  </Button>
                </div>
                <table className="w-full text-left text-sm">
                  <thead className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                    <tr>
                      <th className="px-3 py-2 font-medium">Keep</th>
                      <th className="px-3 py-2 font-medium">Title</th>
                      <th className="px-3 py-2 font-medium">Time</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.url} className="border-t border-[#2a2a2a]">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            className="size-4 cursor-pointer"
                            checked={row.included}
                            disabled={running && row.status !== "Queued"}
                            aria-label={`Include ${row.title}`}
                            onChange={(event) => setRows((current) => current.map((item) => (item.index === row.index ? { ...item, included: event.target.checked } : item)))}
                          />
                        </td>
                        <td className="max-w-56 truncate px-3 py-2">{row.title}</td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.length > 0 ? formatClock(row.length) : "—"}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          <span className="inline-flex items-center gap-2">
                            <span>{rowStatus(row)}</span>
                            {canRetry(row) ? (
                              <button
                                type="button"
                                className="inline-flex cursor-pointer items-center gap-1 text-foreground hover:underline"
                                onClick={() => retryRow(row.index)}
                              >
                                <RotateCcw className="size-3.5" />
                                Retry
                              </button>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <label className="flex cursor-pointer items-center gap-3 text-base">
              <input
                type="checkbox"
                className="size-5 cursor-pointer"
                checked={thumbs}
                disabled={running}
                onChange={(event) => {
                  const next = event.target.checked
                  localStorage.setItem(thumbKey, next ? "yes" : "no")
                  setThumbs(next)
                }}
              />
              Save the thumbnail as the cover
            </label>
            <label className="flex cursor-pointer items-center gap-3 text-base">
              <input
                type="checkbox"
                className="size-5 cursor-pointer"
                checked={keep}
                disabled={running}
                onChange={(event) => setKeep(event.target.checked)}
              />
              Keep the video
            </label>
            {keep ? (
              sameVideo ? (
                <div className="flex flex-wrap gap-2">
                  {(playlist ? [{ height: 360, label: "360p" }, { height: 720, label: "720p" }, { height: 1080, label: "1080p" }] : details.resolutions).map((item) => (
                    <button
                      key={item.height}
                      type="button"
                      disabled={running}
                      className={cn(
                        "cursor-pointer rounded-full border border-white/15 px-3 py-1 text-sm hover:bg-white/10",
                        resolution === item.height && "bg-white text-black hover:bg-white",
                      )}
                      onClick={() => setResolution(item.height)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Look up the video to choose a resolution.</p>
              )
            ) : (
              <p className="text-sm text-muted-foreground">Only the audio is saved, taken from the best available track.</p>
            )}
            <FolderRow
              label="Audio"
              path={audioDir}
              disabled={running}
              onChoose={() => void chooseDir("Audio folder", audioDir, audioKey, setAudioDir).catch((reason: unknown) => setError(message(reason)))}
              onOpen={() => void api.youtubeReveal(audioDir).catch((reason: unknown) => setError(message(reason)))}
            />
            <FolderRow
              label="Videos"
              path={videoDir}
              disabled={running}
              onChoose={() => void chooseDir("Video folder", videoDir, videoKey, setVideoDir).catch((reason: unknown) => setError(message(reason)))}
              onOpen={() => void api.youtubeReveal(videoDir).catch((reason: unknown) => setError(message(reason)))}
            />
            {progress ? (
              <div>
                <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full bg-white transition-[width] duration-150" style={{ width: `${percent}%` }} />
                </div>
                <p className="text-sm text-foreground">
                  {paused ? "Paused" : progress.label}
                  {!paused && progress.phase === "download" ? ` · ${Math.round(percent)}%` : ""}
                </p>
              </div>
            ) : null}
            {error ? <p className="text-sm text-pigment">{error}</p> : null}
            {busy === "download" ? (
              <div className="flex flex-wrap gap-2">
                {paused ? (
                  <Button variant="outline" onClick={requestResume}>
                    <Play className="size-4" />
                    Resume
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => void requestPause()}>
                    <Pause className="size-4" />
                    Pause
                  </Button>
                )}
                {playlist ? (
                  <Button variant="outline" disabled={paused} onClick={() => void requestSkip()}>
                    <SkipForward className="size-4" />
                    Skip
                  </Button>
                ) : null}
                <Button variant="pigment" onClick={() => void requestCancel()}>
                  <Square className="size-4" />
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                disabled={running || !url.trim() || !audioDir || (sameVideo && keep && resolution == null) || (sameVideo && playlist && !rows.some((row) => row.included))}
                onClick={() => void download()}
              >
                Download
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

