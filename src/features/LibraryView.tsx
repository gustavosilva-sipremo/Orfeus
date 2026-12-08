import { Download, ListPlus, MoreHorizontal, Music, Pencil, SlidersHorizontal, Trash2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Cover } from "@/components/Cover"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Slider } from "@/components/ui/slider"
import { LibraryMenu, requestExport, requestFileImport, requestFolderImport } from "@/features/LibraryMenu"
import { TrackBrowse, ListingToolsButton } from "@/features/TrackBrowse"
import * as api from "@/lib/api"
import type { Track } from "@/lib/types"
import { tally } from "@/lib/format"
import { useSectionReady } from "@/lib/section"
import { setSelection, useSelection } from "@/lib/selection"
import { message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"
import { usePlayer } from "@/stores/player"

export function LibraryView() {
  const allTracks = useLibrary((state) => state.tracks)
  const shelves = useLibrary((state) => state.shelves)
  const view = useLibrary((state) => state.view)
  const shelfId = view.kind === "library" ? view.id : ""
  const tracks = useMemo(() => (shelfId ? allTracks.filter((track) => track.shelfId === shelfId) : allTracks), [allTracks, shelfId])
  const shelfName = shelves.find((shelf) => shelf.id === shelfId)?.name ?? "Library"
  const ready = useLibrary((state) => state.ready)
  useSectionReady(ready)
  const playlists = useLibrary((state) => state.playlists)
  const deleteTracks = useLibrary((state) => state.deleteTracks)
  const addToPlaylist = useLibrary((state) => state.addToPlaylist)
  const setEditingId = useLibrary((state) => state.setEditingId)
  const playTracks = usePlayer((state) => state.playTracks)
  const currentId = usePlayer((state) => state.trackId)
  const selected = useSelection()
  const [addIds, setAddIds] = useState<string[]>([])
  const [volumeTrack, setVolumeTrack] = useState<Track | null>(null)
  const [trashIds, setTrashIds] = useState<string[]>([])
  useEffect(() => {
    setSelection([])
  }, [shelfId])

  async function saveGain(track: Track, gain: number) {
    const full = api.desktop() ? await api.getTrack(track.id) : track
    await useLibrary.getState().updateTrack({
      id: track.id,
      title: full.title,
      artist: full.artist,
      album: full.album,
      lyrics: full.lyrics,
      syncedLyrics: full.syncedLyrics,
      lyricAlts: full.lyricAlts,
      gain,
    })
    setVolumeTrack((current) => (current?.id === track.id ? { ...current, gain } : current))
  }

  function playVisible(visible: Track[], index: number) {
    if (!visible[index]) return
    void playTracks(visible, index, "off", null)
  }

  function toggle(id: string) {
    setSelection(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id])
  }

  function queueFor(id: string) {
    if (selected.length > 1 && selected.includes(id)) return selected
    return [id]
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <header className="flex items-start gap-2 px-4 py-3 sm:px-6 sm:py-4">
        <div className="mr-auto min-w-0">
          <h2 className="serif truncate text-2xl sm:text-3xl">{shelfName}</h2>
          <p className="text-base text-muted-foreground">{ready ? `${tracks.length} tracks · ${tally(tracks)}` : "Opening the library…"}</p>
        </div>
        <ListingToolsButton listingKey="library" />
        <LibraryMenu onAddToPlaylist={setAddIds} onMoveToTrash={setTrashIds} />
      </header>
      {!ready ? null : tracks.length === 0 ? (
        <EmptyLibrary filtered={false} onFiles={() => requestFileImport()} onFolder={() => requestFolderImport()} />
      ) : (
        <TrackBrowse
          tracks={tracks}
          currentId={currentId}
          onOpen={playVisible}
          selectedIds={selected}
          onSelectVisible={(ids, on) => setSelection(on ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id)))}
          contextActions={(track) => [
            { label: "Edit", icon: <Pencil className="size-4" />, onSelect: () => setEditingId(track.id) },
            { label: "Track volume", icon: <SlidersHorizontal className="size-4" />, onSelect: () => setVolumeTrack(track) },
            { label: "Add to playlist", icon: <ListPlus className="size-4" />, onSelect: () => setAddIds(queueFor(track.id)) },
            { label: "Export", icon: <Download className="size-4" />, onSelect: () => requestExport(queueFor(track.id)) },
            { label: "Move to Trash", icon: <Trash2 className="size-4" />, onSelect: () => setTrashIds(queueFor(track.id)) },
          ]}
          actions={(track) => (
            <>
              <input
                type="checkbox"
                className="size-5 cursor-pointer"
                checked={selected.includes(track.id)}
                onClick={(event) => event.stopPropagation()}
                onChange={() => toggle(track.id)}
                aria-label={`Select ${track.title}`}
              />
              <TrackMenu
                track={track}
                onEdit={() => setEditingId(track.id)}
                onAdd={() => setAddIds(queueFor(track.id))}
                onVolume={() => setVolumeTrack(track)}
                onExport={() => requestExport(queueFor(track.id))}
                onDelete={() => setTrashIds(queueFor(track.id))}
              />
            </>
          )}
          empty={<EmptyLibrary filtered onFiles={() => requestFileImport()} onFolder={() => requestFolderImport()} />}
        />
      )}
      <Dialog open={addIds.length > 0} onOpenChange={(open) => !open && setAddIds([])}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{addIds.length > 1 ? `Add ${addIds.length} tracks to a playlist` : "Add to playlist"}</DialogTitle>
          </DialogHeader>
          {playlists.length === 0 ? <p className="text-sm text-muted-foreground">Create a playlist first.</p> : null}
          <div className="space-y-1">
            {playlists.map((playlist) => (
              <Button
                key={playlist.id}
                variant="ghost"
                className="h-auto w-full justify-start gap-3 py-1.5"
                onClick={() => {
                  const ids = addIds
                  if (!ids.length) return
                  setAddIds([])
                  void addToPlaylist(playlist.id, ids).then(() => setSelection([])).catch(showError)
                }}
              >
                <Cover path={playlist.coverPath} className="size-10 shrink-0 rounded" />
                <span className="min-w-0 truncate">{playlist.name}</span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={volumeTrack != null} onOpenChange={(open) => !open && setVolumeTrack(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Volume for {volumeTrack?.title}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">This level applies only to this track and multiplies the main volume.</p>
          <div className="mt-4 flex items-center gap-3">
            <Slider
              max={200}
              value={[Math.round((volumeTrack?.gain ?? 1) * 100)]}
              onValueChange={([value]) => {
                if (!volumeTrack) return
                setVolumeTrack({ ...volumeTrack, gain: (value ?? 100) / 100 })
              }}
              onValueCommit={([value]) => {
                if (!volumeTrack) return
                void saveGain(volumeTrack, (value ?? 100) / 100).catch(showError)
              }}
              aria-label="Track volume"
            />
            <span className="w-14 text-right tabular-nums">{Math.round((volumeTrack?.gain ?? 1) * 100)}%</span>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={trashIds.length > 0}
        title={
          trashIds.length > 1
            ? `Move ${trashIds.length} tracks to Trash?`
            : `Move ${tracks.find((track) => track.id === trashIds[0])?.title ?? "this track"} to Trash?`
        }
        body="You can restore them later. The files stay on disk until you delete them from Trash."
        confirm="Move to Trash"
        onOpenChange={(open) => {
          if (!open) setTrashIds([])
        }}
        onConfirm={() => {
          const ids = trashIds
          if (!ids.length) return
          setTrashIds([])
          void deleteTracks(ids)
            .then(() => setSelection([]))
            .catch(showError)
        }}
      />
    </section>
  )
}

function TrackMenu({
  track,
  onEdit,
  onAdd,
  onVolume,
  onExport,
  onDelete,
}: {
  track: Track
  onEdit: () => void
  onAdd: () => void
  onVolume: () => void
  onExport: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${track.title}`}>
          <MoreHorizontal className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}><Pencil className="size-4" />Edit</DropdownMenuItem>
        <DropdownMenuItem onSelect={onVolume}><SlidersHorizontal className="size-4" />Track volume</DropdownMenuItem>
        <DropdownMenuItem onSelect={onAdd}><ListPlus className="size-4" />Add to playlist</DropdownMenuItem>
        <DropdownMenuItem onSelect={onExport}><Download className="size-4" />Export</DropdownMenuItem>
        <DropdownMenuItem onSelect={onDelete}><Trash2 className="size-4" />Move to Trash</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EmptyLibrary({ filtered, onFiles, onFolder }: { filtered: boolean; onFiles: () => void; onFolder: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <Music className="mb-3 size-10 text-primary" />
      <h3 className="serif text-3xl">{filtered ? "Nothing matches that name" : "The library is empty"}</h3>
      <p className="mt-2 max-w-sm text-base text-muted-foreground">
        {filtered ? "Try another title, artist, or album." : "Import several files at once, or point at a whole folder."}
      </p>
      {filtered ? null : (
        <div className="mt-4 flex gap-2">
          <Button onClick={onFiles}>Import files</Button>
          <Button variant="outline" onClick={onFolder}>Choose a folder</Button>
        </div>
      )}
    </div>
  )
}

function showError(error: unknown) {
  useLibrary.setState({ error: message(error) })
}
