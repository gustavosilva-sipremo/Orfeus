import { open } from "@tauri-apps/plugin-dialog"
import { ArrowDown, ArrowUp, Disc, Package, Pencil, Play, Trash2 } from "lucide-react"
import { useEffect, useMemo, useState, type DragEvent } from "react"
import { Cover } from "@/components/Cover"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { BurnDialog } from "@/features/BurnDialog"
import { ExtractDialog } from "@/features/ExtractDialog"
import { CoverPicker } from "@/features/CoverPicker"
import { ImageAdjuster } from "@/features/ImageAdjuster"
import { TrackBrowse, ListingToolsButton } from "@/features/TrackBrowse"
import { isBuiltinBackground, useAppearance } from "@/lib/appearance"
import * as api from "@/lib/api"
import { imageFileFromList, imageFromClipboard, isImagePath, stageImageFile, watchCoverDrop } from "@/lib/covers"
import { artistLabel, formatDuration, loopHint, loopLabel, nextLoop, sourceLabel, tally } from "@/lib/format"
import type { Track } from "@/lib/types"
import { useSectionReady } from "@/lib/section"
import { message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"
import { usePlayer } from "@/stores/player"

export function PlaylistView({ id }: { id: string }) {
  const ready = useLibrary((state) => state.ready)
  const playlist = useLibrary((state) => state.playlists.find((item) => item.id === id))
  const tracks = useLibrary((state) => state.tracks)
  const savePlaylist = useLibrary((state) => state.savePlaylist)
  const deletePlaylist = useLibrary((state) => state.deletePlaylist)
  const removeFromPlaylist = useLibrary((state) => state.removeFromPlaylist)
  const movePlaylistTrack = useLibrary((state) => state.movePlaylistTrack)
  const addToPlaylist = useLibrary((state) => state.addToPlaylist)
  const playTracks = usePlayer((state) => state.playTracks)
  const currentId = usePlayer((state) => state.trackId)
  const [name, setName] = useState(playlist?.name ?? "")
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    setName(playlist?.name ?? "")
  }, [playlist?.id, playlist?.name])
  const [picked, setPicked] = useState<string[]>([])
  const [savedOpen, setSavedOpen] = useState(false)
  const [backgroundOpen, setBackgroundOpen] = useState(false)
  const [coverDropping, setCoverDropping] = useState(false)
  const [burnOpen, setBurnOpen] = useState(false)
  const [extractOpen, setExtractOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmCover, setConfirmCover] = useState(false)
  const [confirmTrack, setConfirmTrack] = useState<Track | null>(null)
  const [adjustTarget, setAdjustTarget] = useState<"cover" | "background" | null>(null)
  const appBackground = useAppearance().background
  useSectionReady(ready)

  const ordered = useMemo(() => {
    if (!playlist) return []
    return playlist.trackIds
      .map((trackId) => tracks.find((track) => track.id === trackId))
      .filter((track): track is Track => track != null)
  }, [playlist, tracks])

  useEffect(() => {
    return watchCoverDrop((path) => {
      if (!isImagePath(path) || !sheetOpen || useLibrary.getState().editingId) return
      void savePlaylist({ id, coverSource: path }).catch(showError)
    })
  }, [id, savePlaylist, sheetOpen])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (!sheetOpen || useLibrary.getState().editingId) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return
      const file = imageFromClipboard(event.clipboardData)
      if (!file) return
      event.preventDefault()
      void stageImageFile(file)
        .then((path) => savePlaylist({ id, coverSource: path }))
        .catch(showError)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [id, sheetOpen])

  if (!ready) return null

  if (!playlist) {
    return <p className="p-6 text-muted-foreground">That playlist is no longer here.</p>
  }

  const shownName = name
  const current = playlist

  async function applyCoverFile(file: File) {
    const path = await stageImageFile(file)
    await savePlaylist({ id, coverSource: path })
  }

  function dropCover(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    event.stopPropagation()
    setCoverDropping(false)
    const file = imageFileFromList(event.dataTransfer.files)
    if (!file) return
    void applyCoverFile(file).catch(showError)
  }

  async function changeCover() {
    if (!api.desktop()) {
      useLibrary.setState({ notice: "The playlist cover is chosen in the desktop app." })
      return
    }
    const pickedCover = await open({
      title: "Playlist cover",
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif", "avif"] }],
    })
    if (typeof pickedCover !== "string") return
    await savePlaylist({ id: current.id, coverSource: pickedCover })
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <header className="flex items-start gap-2 px-4 py-3 sm:px-6 sm:py-4">
        <div className="mr-auto flex min-w-0 items-center gap-4">
          <Cover path={playlist.coverPath} className="size-16 shrink-0 rounded-xl sm:size-20" />
          <div className="min-w-0">
            <p className="text-xs tracking-[0.22em] text-gold uppercase">Playlist</p>
            <h2 className="serif truncate text-3xl sm:text-4xl">{playlist.name}</h2>
            <p className="text-base text-muted-foreground">{ordered.length} tracks · {tally(ordered)}</p>
          </div>
        </div>
        <ListingToolsButton listingKey="playlist" />
        <Button variant="outline" size="icon" className="shrink-0 border-white/10 bg-black/35 backdrop-blur-md hover:bg-black/55" aria-label="Edit playlist" onClick={() => setSheetOpen(true)}>
          <Pencil className="size-4" />
        </Button>
      </header>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent>
          <SheetTitle>Edit playlist</SheetTitle>
          <p className="mt-1 text-sm text-muted-foreground">Icon, background, playback, and the disc actions live here.</p>
          <div data-wheel-scroll="" className="mt-5 flex min-h-0 flex-1 flex-col gap-5 overflow-auto pr-1">
            <section className="glass space-y-3 rounded-2xl p-4">
              <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Name</h3>
              <Input
                value={shownName}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => {
                  const next = shownName.trim()
                  if (next && next !== playlist.name) void savePlaylist({ id: playlist.id, name: next }).catch(showError)
                }}
                aria-label="Playlist name"
                maxLength={80}
              />
            </section>
            <section
              className={`glass space-y-3 rounded-2xl p-4 ${coverDropping ? "ring-2 ring-white" : ""}`}
              onDragEnter={(event) => {
                event.preventDefault()
                setCoverDropping(true)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setCoverDropping(false)}
              onDrop={(event) => void dropCover(event)}
            >
              <h3 className="text-center text-sm tracking-[0.16em] text-gold uppercase">Icon</h3>
              <Cover path={playlist.coverPath} className="mx-auto size-40 rounded-xl" />
              <p className="text-center text-sm text-muted-foreground">Drop a picture here, or paste one with Ctrl+V. The icon is separate from the playlist background.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void changeCover().catch(showError)}>Choose file</Button>
                <Button variant="outline" size="sm" onClick={() => setSavedOpen(true)}>Saved covers</Button>
                <Button variant="outline" size="sm" disabled={!playlist.coverPath} onClick={() => setAdjustTarget("cover")}>Adjust</Button>
                <Button variant="ghost" size="sm" disabled={!playlist.coverPath} onClick={() => setConfirmCover(true)}>Remove</Button>
              </div>
            </section>
            <section className="glass space-y-3 rounded-2xl p-4">
              <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Background</h3>
              <p className="text-sm text-muted-foreground">Shown behind the app while this playlist is open.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setBackgroundOpen(true)}>Choose background</Button>
                <Button variant="outline" onClick={() => setAdjustTarget("background")}>Adjust</Button>
              </div>
            </section>
            <section className="glass space-y-3 rounded-2xl p-4">
              <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Playback</h3>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void playTracks(ordered, 0, playlist.loopMode, playlist.id)} disabled={!ordered.length}>
                  <Play className="size-5" />
                  Play
                </Button>
                <Button variant="outline" title={loopHint(playlist.loopMode)} onClick={() => void savePlaylist({ id: playlist.id, loopMode: nextLoop(playlist.loopMode) }).catch(showError)}>
                  {loopLabel(playlist.loopMode)}
                </Button>
                <Button variant="outline" onClick={() => { setSheetOpen(false); setAdding(true) }}>Add tracks</Button>
              </div>
            </section>
            <section className="glass space-y-3 rounded-2xl p-4">
              <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Disc</h3>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={!ordered.length} onClick={() => setExtractOpen(true)}>
                  <Package className="size-5" />
                  Extract playlist
                </Button>
                <Button variant="outline" disabled={!ordered.length} onClick={() => setBurnOpen(true)}>
                  <Disc className="size-5" />
                  Burn CD or DVD
                </Button>
              </div>
            </section>
            <Button variant="pigment" className="h-auto shrink-0 px-6 py-4" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-5" />
              Delete playlist
            </Button>
          </div>
        </SheetContent>
      </Sheet>
      <BurnDialog open={burnOpen} trackIds={ordered.map((track) => track.id)} onOpenChange={setBurnOpen} />
      <ExtractDialog
        open={extractOpen}
        title="Extract playlist"
        hint="Saves a .orfeus package and a zip of the tracks, named 01. Track name, in the folder you choose."
        onOpenChange={setExtractOpen}
        onStart={async (dir) => {
          const report = await api.extractPlaylist(playlist.id, dir)
          useLibrary.setState({ notice: `Saved the .orfeus package and a zip with ${report.exported} ${report.exported === 1 ? "track" : "tracks"}.` })
          if (report.errors[0]) useLibrary.setState({ error: report.errors[0] })
        }}
      />
      <CoverPicker open={savedOpen} onOpenChange={setSavedOpen} onPick={(path) => void savePlaylist({ id, coverSource: path }).catch(showError)} />
      <CoverPicker
        open={backgroundOpen}
        onOpenChange={setBackgroundOpen}
        title="Playlist background"
        includeDefault
        onPick={(path) => {
          const save = isBuiltinBackground(path)
            ? savePlaylist({ id, clearBackground: true })
            : savePlaylist({ id, backgroundSource: path })
          void save.catch(showError)
        }}
      />
      <ImageAdjuster
        open={adjustTarget != null}
        source={adjustTarget === "background" ? (playlist.backgroundPath || appBackground) : playlist.coverPath}
        mode={adjustTarget === "background" ? "background" : "cover"}
        onOpenChange={(open) => { if (!open) setAdjustTarget(null) }}
        onSave={async (path) => {
          if (adjustTarget === "background") await savePlaylist({ id, backgroundSource: path })
          else await savePlaylist({ id, coverSource: path })
        }}
      />
      <ConfirmDialog
        open={confirmCover}
        title="Remove this icon?"
        body="The playlist keeps its name, tracks, and background. Only the icon picture is cleared."
        confirm="Remove icon"
        onOpenChange={setConfirmCover}
        onConfirm={() => {
          setConfirmCover(false)
          void savePlaylist({ id, clearCover: true }).catch(showError)
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${playlist.name}?`}
        body="The playlist is removed. The songs stay in the library."
        confirm="Delete playlist"
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          setConfirmDelete(false)
          setSheetOpen(false)
          void deletePlaylist(playlist.id).catch(showError)
        }}
      />
      <ConfirmDialog
        open={confirmTrack != null}
        title={`Remove ${confirmTrack?.title ?? "this track"}?`}
        body="It leaves this playlist. The song stays in the library."
        confirm="Remove"
        onOpenChange={(open) => { if (!open) setConfirmTrack(null) }}
        onConfirm={() => {
          if (!confirmTrack) return
          const trackId = confirmTrack.id
          setConfirmTrack(null)
          void removeFromPlaylist(playlist.id, trackId).catch(showError)
        }}
      />
      <TrackBrowse
        tracks={ordered}
        currentId={currentId}
        manualSort
        listingKey="playlist"
        onOpen={(visible, index) => void playTracks(visible, index, playlist.loopMode, playlist.id)}
        contextActions={(track) => [
          { label: "Remove from playlist", icon: <Trash2 className="size-4" />, onSelect: () => setConfirmTrack(track) },
        ]}
        empty={
          <div>
            <h3 className="serif text-3xl">This playlist has no tracks yet</h3>
            <Button className="mt-4" onClick={() => setAdding(true)}>Add from the library</Button>
          </div>
        }
        actions={(track) => (
          <Button variant="ghost" size="icon" aria-label="Remove from playlist" onClick={() => setConfirmTrack(track)}>
            <Trash2 className="size-5" />
          </Button>
        )}
        reorder={(track) => (
          <>
            <Button variant="ghost" size="icon" aria-label="Move up" onClick={() => void movePlaylistTrack(playlist.id, track.id, -1)}>
              <ArrowUp className="size-5" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Move down" onClick={() => void movePlaylistTrack(playlist.id, track.id, 1)}>
              <ArrowDown className="size-5" />
            </Button>
          </>
        )}
      />
      <Dialog open={adding} onOpenChange={(open) => { setAdding(open); if (!open) setPicked([]) }}>
        <DialogContent className="flex h-[min(40rem,calc(100%-2rem))] w-[min(64rem,calc(100%-2rem))] flex-col">
          <DialogHeader>
            <DialogTitle>Add tracks</DialogTitle>
          </DialogHeader>
          <TrackPicker
            tracks={tracks}
            memberIds={playlist.trackIds}
            picked={picked}
            onPicked={setPicked}
            onAdd={() => {
              const ids = picked.filter((id) => !playlist.trackIds.includes(id))
              if (!ids.length) return
              void addToPlaylist(playlist.id, ids)
                .then(() => {
                  setPicked([])
                  setAdding(false)
                })
                .catch(showError)
            }}
          />
        </DialogContent>
      </Dialog>
    </section>
  )
}

function TrackPicker({
  tracks,
  memberIds,
  picked,
  onPicked,
  onAdd,
}: {
  tracks: Track[]
  memberIds: string[]
  picked: string[]
  onPicked: (ids: string[]) => void
  onAdd: () => void
}) {
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const visible = tracks.filter((track) => !needle || `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(needle))
  const selectable = visible.filter((track) => !memberIds.includes(track.id))
  const allSelected = selectable.length > 0 && selectable.every((track) => picked.includes(track.id))

  function toggle(id: string) {
    if (memberIds.includes(id)) return
    onPicked(picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id])
  }

  function toggleVisible() {
    if (allSelected) onPicked(picked.filter((id) => !selectable.some((track) => track.id === id)))
    else onPicked([...new Set([...picked, ...selectable.map((track) => track.id)])])
  }

  return (
    <>
      <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search title, artist, or album" aria-label="Filter tracks" maxLength={80} />
      <div data-wheel-scroll="" className="min-h-0 flex-1 overflow-auto">
        {visible.length === 0 ? (
          <p className="px-2 py-6 text-sm text-muted-foreground">{tracks.length === 0 ? "The library is empty." : "No tracks match that search."}</p>
        ) : (
          <table className="w-full border-separate border-spacing-y-1 text-left">
            <thead className="sticky top-0 z-10 bg-black/80 text-xs tracking-[0.14em] text-muted-foreground uppercase">
              <tr>
                <th className="w-10 px-2 py-2">
                  <input type="checkbox" className="size-5 cursor-pointer" checked={allSelected} onChange={toggleVisible} aria-label="Select visible tracks" disabled={!selectable.length} />
                </th>
                <th className="px-2 py-2 font-medium">Cover</th>
                <th className="px-2 py-2 font-medium">Title</th>
                <th className="px-2 py-2 font-medium">Artist</th>
                <th className="px-2 py-2 font-medium">Album</th>
                <th className="px-2 py-2 font-medium">Source</th>
                <th className="px-2 py-2 font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((track) => {
                const member = memberIds.includes(track.id)
                const selected = member || picked.includes(track.id)
                return (
                  <tr key={track.id} className={member ? "text-muted-foreground" : "cursor-pointer hover:bg-white/10"} onClick={() => toggle(track.id)}>
                    <td className="rounded-l-lg px-2 py-1.5">
                      <input
                        type="checkbox"
                        className="size-5 cursor-pointer disabled:cursor-not-allowed"
                        checked={selected}
                        disabled={member}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggle(track.id)}
                        aria-label={member ? `${track.title} is already in the playlist` : `Select ${track.title}`}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <Cover path={track.coverPath} className="size-10 rounded" />
                    </td>
                    <td className="max-w-56 px-2 py-1.5">
                      <span className="block truncate text-base text-foreground">{track.title}</span>
                      {member ? <span className="text-xs tracking-[0.14em] uppercase">In playlist</span> : null}
                      {track.missing ? <span className="text-xs text-pigment">Missing file</span> : null}
                    </td>
                    <td className="max-w-40 truncate px-2 py-1.5 text-sm">{artistLabel(track.artist)}</td>
                    <td className="max-w-40 truncate px-2 py-1.5 text-sm">{track.album || "—"}</td>
                    <td className="max-w-48 truncate px-2 py-1.5 text-sm" title={track.path}>{sourceLabel(track)}</td>
                    <td className="rounded-r-lg px-2 py-1.5 text-sm tabular-nums">{formatDuration(track.durationMs)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      <Button disabled={!picked.length} onClick={onAdd}>
        Add {picked.length ? `${picked.length} ` : ""}{picked.length === 1 ? "track" : "tracks"}
      </Button>
    </>
  )
}

function showError(error: unknown) {
  useLibrary.setState({ error: message(error) })
}
