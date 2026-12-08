import { open } from "@tauri-apps/plugin-dialog"
import { Search } from "lucide-react"
import { useEffect, useRef, useState, type DragEvent } from "react"
import { Cover } from "@/components/Cover"
import { CubeLoader } from "@/components/kit/CubeLoader"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { Slider } from "@/components/ui/slider"
import { Textarea } from "@/components/ui/textarea"
import { CoverPicker } from "@/features/CoverPicker"
import { ImageAdjuster } from "@/features/ImageAdjuster"
import * as api from "@/lib/api"
import { imageFileFromList, imageFromClipboard, stageImageFile, watchCoverDrop } from "@/lib/covers"
import type { FieldLookup, LyricAlt, LyricOption, SearchHit } from "@/lib/types"
import { sourceKind } from "@/lib/format"
import { message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"
import { usePlayer } from "@/stores/player"

export function EditorSheet() {
  const editingId = useLibrary((state) => state.editingId)
  const track = useLibrary((state) => state.tracks.find((item) => item.id === editingId))
  const setEditingId = useLibrary((state) => state.setEditingId)
  const updateTrack = useLibrary((state) => state.updateTrack)
  const searchMetadata = useLibrary((state) => state.searchMetadata)
  const fetchCover = useLibrary((state) => state.fetchCover)
  const [title, setTitle] = useState("")
  const [artist, setArtist] = useState("")
  const [album, setAlbum] = useState("")
  const [lyrics, setLyrics] = useState("")
  const [syncedLyrics, setSyncedLyrics] = useState("")
  const [lyricAlts, setLyricAlts] = useState<LyricAlt[]>([])
  const [altLabel, setAltLabel] = useState("")
  const [altLyrics, setAltLyrics] = useState("")
  const [altSynced, setAltSynced] = useState("")
  const [searchAlbum, setSearchAlbum] = useState("")
  const [searchKind, setSearchKind] = useState("")
  const [options, setOptions] = useState<LyricOption[]>([])
  const [gain, setGain] = useState(1)
  const [coverSource, setCoverSource] = useState<string | null>(null)
  const [clearCover, setClearCover] = useState(false)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [lookups, setLookups] = useState<FieldLookup[]>([])
  const [searching, setSearching] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [localError, setLocalError] = useState<string | null>(null)
  const [coverDropping, setCoverDropping] = useState(false)
  const [savedOpen, setSavedOpen] = useState(false)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [confirmAlt, setConfirmAlt] = useState<string | null>(null)
  const playingId = usePlayer((state) => state.trackId)
  const loadedId = useRef<string | null>(null)

  useEffect(() => {
    if (!editingId) {
      loadedId.current = null
      return
    }
    if (!track || loadedId.current === editingId) return
    loadedId.current = editingId
    setTitle(track.title)
    setArtist(track.artist)
    setAlbum(track.album)
    setLyrics(track.lyrics)
    setSyncedLyrics(track.syncedLyrics)
    setLyricAlts(track.lyricAlts)
    setAltLabel("")
    setAltLyrics("")
    setAltSynced("")
    setSearchAlbum(track.album)
    setSearchKind("")
    setOptions([])
    setGain(track.gain)
    setCoverSource(null)
    setClearCover(false)
    setHits([])
    setLookups([])
    setLocalError(null)
    if (!api.desktop() || !editingId) return
    let alive = true
    void api.getTrack(editingId).then((full) => {
      if (!alive || loadedId.current !== editingId) return
      setLyrics(full.lyrics)
      setSyncedLyrics(full.syncedLyrics)
      setLyricAlts(full.lyricAlts)
    }).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [editingId, track?.id])

  const preview = clearCover ? null : coverSource ?? track?.coverPath ?? null

  useEffect(() => {
    if (!editingId) return
    return watchCoverDrop((path) => {
      setCoverSource(path)
      setClearCover(false)
      setLocalError(null)
    })
  }, [editingId])

  useEffect(() => {
    if (!editingId) return
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return
      const file = imageFromClipboard(event.clipboardData)
      if (!file) return
      event.preventDefault()
      void useImage(file)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [editingId])

  async function useImage(file: File) {
    try {
      const path = await stageImageFile(file)
      setCoverSource(path)
      setClearCover(false)
      setLocalError(null)
    } catch (error) {
      setLocalError(message(error))
    }
  }

  function dropImage(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    setCoverDropping(false)
    const file = imageFileFromList(event.dataTransfer.files)
    if (!file) {
      setLocalError("Drop an image.")
      return
    }
    void useImage(file)
  }

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((current) => Math.max(0, current - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  async function chooseCover() {
    if (!api.desktop()) {
      setLocalError("Cover art is chosen in the desktop app.")
      return
    }
    const picked = await open({
      title: "Choose cover",
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif", "avif"] }],
    })
    if (typeof picked !== "string") return
    setCoverSource(picked)
    setClearCover(false)
  }

  async function search() {
    if (cooldown > 0) return
    setSearching(true)
    setLocalError(null)
    try {
      const found = await searchMetadata(title, artist, searchAlbum, searchKind)
      setHits(found.hits)
      setLookups(found.lookups)
      setOptions(found.lyricOptions)
    } catch (error) {
      setHits([])
      setOptions([])
      setLocalError(message(error))
    } finally {
      setSearching(false)
      setCooldown(2)
    }
  }

  async function applyHit(hit: SearchHit) {
    setTitle(hit.title)
    setArtist(hit.artist)
    setAlbum(hit.album)
    setLyrics(hit.lyrics ?? "")
    setSyncedLyrics(hit.syncedLyrics ?? "")
    if (hit.coverUrl) {
      const path = hit.coverUrl.startsWith("https://") ? await fetchCover(hit.coverUrl) : hit.coverUrl
      if (path) {
        setCoverSource(path)
        setClearCover(false)
      } else {
        setLocalError("The cover could not be saved.")
      }
    }
    setHits([])
  }

  function keepAlt(label: string, nextLyrics: string, nextSynced: string) {
    const name = label.trim()
    if (!name || (!nextLyrics.trim() && !nextSynced.trim())) return
    setLyricAlts((current) => {
      const next = { label: name, lyrics: nextLyrics, syncedLyrics: nextSynced }
      const rest = current.filter((item) => item.label !== name)
      return [...rest, next].slice(0, 12)
    })
  }

  async function save() {
    if (!track) return
    if (!title.trim()) {
      setLocalError("The title cannot be empty.")
      return
    }
    try {
      await updateTrack({
        id: track.id,
        title: title.trim(),
        artist: artist.trim(),
        album: album.trim(),
        lyrics,
        syncedLyrics,
        lyricAlts,
        gain,
        coverSource,
        clearCover,
      })
      setEditingId(null)
    } catch (error) {
      setLocalError(message(error))
    }
  }

  return (
    <Sheet open={editingId != null} onOpenChange={(open) => !open && setEditingId(null)}>
      <SheetContent>
        <SheetTitle>Edit track</SheetTitle>
        <p className="mt-1 text-sm text-muted-foreground">
          {playingId && playingId === track?.id
            ? "This track is playing. Saving the artist, title, or cover updates the player without reopening the file."
            : "Changes stay in Orfeus. The original file changes only when you export."}
        </p>
        {!track ? <p className="mt-6 text-base text-muted-foreground">This track is no longer in the library.</p> : null}
        <div data-wheel-scroll="" className="mt-5 flex min-h-0 flex-1 flex-col gap-5 overflow-auto pr-1">
          <section
            className={`glass space-y-3 rounded-2xl p-4 ${coverDropping ? "ring-2 ring-white" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault()
              setCoverDropping(true)
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setCoverDropping(false)}
            onDrop={dropImage}
          >
            <h3 className="text-center text-sm tracking-[0.16em] text-gold uppercase">Artwork</h3>
            <Cover path={preview} className="mx-auto size-40 rounded-xl" />
            <p className="text-center text-sm text-muted-foreground">Click this section, then press Ctrl+V, or drop an image here.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void chooseCover()}>File</Button>
              <Button variant="outline" size="sm" onClick={() => setSavedOpen(true)}>Saved</Button>
              <Button variant="outline" size="sm" disabled={!preview} onClick={() => setAdjustOpen(true)}>Adjust</Button>
              <Button variant="ghost" size="sm" disabled={!preview} onClick={() => setConfirmClear(true)}>Remove</Button>
            </div>
          </section>
          <ConfirmDialog
            open={confirmClear}
            title="Remove this cover?"
            body="The picture leaves this track when you save. The audio file stays where it is."
            confirm="Remove cover"
            onOpenChange={setConfirmClear}
            onConfirm={() => {
              setClearCover(true)
              setCoverSource(null)
              setConfirmClear(false)
            }}
          />
          <ConfirmDialog
            open={confirmAlt != null}
            title={`Remove ${confirmAlt ?? "this version"}?`}
            body="This lyric version leaves the track when you save."
            confirm="Remove version"
            onOpenChange={(open) => { if (!open) setConfirmAlt(null) }}
            onConfirm={() => {
              if (!confirmAlt) return
              const label = confirmAlt
              setConfirmAlt(null)
              setLyricAlts((current) => current.filter((alt) => alt.label !== label))
            }}
          />
          <CoverPicker
            open={savedOpen}
            onOpenChange={setSavedOpen}
            onPick={(path) => {
              setCoverSource(path)
              setClearCover(false)
            }}
          />
          <ImageAdjuster
            open={adjustOpen}
            source={preview}
            mode="cover"
            onOpenChange={setAdjustOpen}
            onSave={(path) => {
              setCoverSource(path)
              setClearCover(false)
            }}
          />
          <section className="glass space-y-3 rounded-2xl p-4">
            <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Details</h3>
            <Field id="title" label="Title" value={title} onChange={setTitle} />
            <Field id="artist" label="Artist" value={artist} onChange={setArtist} />
            <Field id="album" label="Album" value={album} onChange={setAlbum} />
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <Field id="search-album" label="Search album" value={searchAlbum} onChange={setSearchAlbum} />
              <div className="space-y-1.5">
                <Label htmlFor="search-kind">Release type</Label>
                <select id="search-kind" className="h-11 w-full cursor-pointer rounded-md border border-white/10 bg-black px-3 text-base" value={searchKind} onChange={(event) => setSearchKind(event.target.value)}>
                  <option value="">Any type</option>
                  <option value="Album">Album</option>
                  <option value="Single">Single</option>
                  <option value="EP">EP</option>
                  <option value="Live">Live</option>
                </select>
              </div>
            </div>
          </section>
          {track ? (
            <section className="glass space-y-2 rounded-2xl p-4">
              <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Source</h3>
              <p className="text-base">{sourceKind(track)}</p>
              <p className="text-sm break-all text-muted-foreground">{track.path}</p>
            </section>
          ) : null}
          <section className="glass space-y-3 rounded-2xl p-4">
            <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Track volume</h3>
            <Label htmlFor="gain">{Math.round(gain * 100)}% of the main volume. Up to 200% plays louder than the main level.</Label>
            <Slider id="gain" max={200} value={[Math.round(gain * 100)]} onValueChange={([value]) => setGain((value ?? 100) / 100)} aria-label="Track volume" />
          </section>
          <section className="glass space-y-3 rounded-2xl p-4">
            <h3 className="text-sm tracking-[0.16em] text-gold uppercase">Lyrics and sync</h3>
            <Button variant="secondary" onClick={() => void search()} disabled={searching || cooldown > 0}>
              {searching ? <CubeLoader size={22} label="Searching" /> : <Search className="size-4" />}
              {searching ? "Searching…" : cooldown > 0 ? `Wait ${cooldown}s` : "Search cover, lyrics, and sync"}
            </Button>
            <p className="text-sm text-muted-foreground">MusicBrainz supplies the recording, Cover Art Archive or iTunes the image, and LRCLIB the lyrics. The wait avoids too many requests.</p>
            {localError ? <p className="text-base text-pigment">{localError}</p> : null}
            {lookups.length ? (
              <ul className="space-y-1">
                {lookups.map((item) => (
                  <li key={item.field} className={item.outcome === "error" ? "text-sm text-pigment" : "text-sm text-muted-foreground"}>
                    <span className="text-foreground">{lookupLabel(item.field)}: </span>
                    {item.detail}
                  </li>
                ))}
              </ul>
            ) : null}
            {hits.length ? (
              <ul className="space-y-2">
                {hits.map((hit, index) => (
                  <li key={`${hit.title}-${index}`} className="rounded-lg border border-white/15 p-3">
                    <div className="flex gap-3">
                      <Cover path={hit.coverUrl} className="size-20 shrink-0 rounded-md" />
                      <div className="min-w-0">
                        <p className="text-base font-medium">{hit.title}</p>
                        <p className="text-sm text-muted-foreground">{hit.artist}{hit.album ? ` · ${hit.album}` : ""}{hit.releaseType ? ` · ${hit.releaseType}` : ""}</p>
                        <p className="mt-1 text-sm text-gold">{hit.syncedLyrics ? "Timed lyrics included" : hit.lyrics ? "Plain lyrics only" : "No lyrics in this match"}</p>
                        <Button className="mt-3" size="sm" onClick={() => void applyHit(hit)}>Use</Button>
                      </div>
                    </div>
                    {hit.lyrics ? <p className="mt-2 line-clamp-3 text-sm whitespace-pre-wrap">{hit.lyrics}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="lyrics">Lyrics</Label>
              <Textarea id="lyrics" value={lyrics} onChange={(event) => setLyrics(event.target.value)} maxLength={20000} className="min-h-24" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="synced">Timed lyrics</Label>
              <Textarea id="synced" value={syncedLyrics} onChange={(event) => setSyncedLyrics(event.target.value)} maxLength={20000} className="min-h-24 font-mono text-sm" placeholder={"[00:12.00] first line"} />
              <p className="text-sm text-muted-foreground">Search fills this when LRCLIB has timestamps. You can also paste LRC or stamp lines on the stage.</p>
            </div>
            {options.length ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Other lyrics found for this song. Use one now, or keep it as another version.</p>
                {options.map((option, index) => (
                  <div key={`${option.label}-${index}`} className="rounded-lg border border-white/15 p-3">
                    <p className="text-sm font-medium">{option.label}</p>
                    <p className="mt-1 line-clamp-2 text-sm whitespace-pre-wrap text-muted-foreground">{option.lyrics}</p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => { setLyrics(option.lyrics ?? ""); setSyncedLyrics(option.syncedLyrics ?? "") }}>Use</Button>
                      <Button size="sm" variant="ghost" onClick={() => keepAlt(option.label, option.lyrics ?? "", option.syncedLyrics ?? "")}>Keep as another version</Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="space-y-2 rounded-lg border border-white/10 p-3">
              <p className="text-sm font-medium">Another version</p>
              <Input value={altLabel} maxLength={80} placeholder="Label, such as English or Live" onChange={(event) => setAltLabel(event.target.value)} />
              <Textarea value={altLyrics} maxLength={20000} placeholder="Lyrics" onChange={(event) => setAltLyrics(event.target.value)} className="min-h-20" />
              <Textarea value={altSynced} maxLength={20000} placeholder="Timed lyrics, optional" onChange={(event) => setAltSynced(event.target.value)} className="min-h-20 font-mono text-sm" />
              <Button size="sm" variant="outline" onClick={() => { keepAlt(altLabel, altLyrics, altSynced); setAltLabel(""); setAltLyrics(""); setAltSynced("") }}>Add version</Button>
            </div>
            {lyricAlts.length ? (
              <ul className="space-y-2">
                {lyricAlts.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2">
                    <span className="truncate text-sm">{item.label}</span>
                    <span className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => { setLyrics(item.lyrics); setSyncedLyrics(item.syncedLyrics) }}>Use</Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmAlt(item.label)}>Remove</Button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
        <Button className="mt-4" onClick={() => void save()}>Save</Button>
      </SheetContent>
    </Sheet>
  )
}

function lookupLabel(field: string) {
  if (field === "cover") return "Cover"
  if (field === "lyrics") return "Lyrics"
  return "Title and metadata"
}

function Field({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} maxLength={180} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}
