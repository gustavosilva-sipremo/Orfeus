import { ChevronUp, Image, LayoutGrid, List } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react"
import { Cover } from "@/components/Cover"
import { Pager } from "@/components/Pager"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { useAppearance, writeFollowPlayingCover } from "@/lib/appearance"
import { artistLabel, formatBytes, formatDuration, isRecent, sourceLabel } from "@/lib/format"
import { usePlayer } from "@/stores/player"
import type { Track } from "@/lib/types"

type Mode = "list" | "cards"
type Filter = "all" | "lyrics" | "cover" | "missing"
type Sort = "manual" | "title" | "artist" | "album" | "duration" | "added" | "size"

const legacyKey = "orfeus-listing"
const selectClass = "h-11 cursor-pointer rounded-md border border-white/10 bg-black px-3 text-base text-foreground [color-scheme:dark] [&>option]:bg-black [&>option]:text-foreground"
const newTag = "mr-2 text-xs font-semibold tracking-[0.14em] text-amber-200 uppercase drop-shadow-[0_0_8px_rgba(252,211,77,0.95)]"

const toolsEvent = "orfeus-listing-tools"

function storageKey(listingKey: string) {
  return `orfeus-listing-${listingKey}`
}

function readChrome(listingKey: string): { mode: Mode; size: number; filter: Filter; sort: Sort; tools: boolean } {
  try {
    const stored = localStorage.getItem(`orfeus-listing-${listingKey}`) ?? (listingKey === "library" ? localStorage.getItem(legacyKey) : null)
    const raw = JSON.parse(stored ?? "") as { mode?: string; size?: number; filter?: Filter; sort?: Sort; tools?: boolean }
    const filter = raw.filter === "lyrics" || raw.filter === "cover" || raw.filter === "missing" ? raw.filter : "all"
    const sort = raw.sort === "manual" || raw.sort === "artist" || raw.sort === "album" || raw.sort === "duration" || raw.sort === "added" || raw.sort === "size" ? raw.sort : "title"
    return {
      mode: raw.mode === "cards" ? "cards" : "list",
      size: typeof raw.size === "number" ? Math.min(100, Math.max(0, raw.size)) : 42,
      filter,
      sort,
      tools: raw.tools !== false,
    }
  } catch {
    return { mode: "list", size: 42, filter: "all", sort: "title", tools: true }
  }
}

function writeChrome(listingKey: string, patch: Partial<{ mode: Mode; size: number; filter: Filter; sort: Sort; tools: boolean }>) {
  const chrome = readChrome(listingKey)
  localStorage.setItem(storageKey(listingKey), JSON.stringify({ ...chrome, ...patch }))
}

function publishTools(listingKey: string, open: boolean) {
  writeChrome(listingKey, { tools: open })
  window.dispatchEvent(new CustomEvent(toolsEvent, { detail: listingKey }))
}

export function useToolsOpen(listingKey: string) {
  const [open, setOpen] = useState(() => readChrome(listingKey).tools)
  useEffect(() => {
    const sync = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== listingKey) return
      setOpen(readChrome(listingKey).tools)
    }
    window.addEventListener(toolsEvent, sync)
    return () => window.removeEventListener(toolsEvent, sync)
  }, [listingKey])
  return [open, (next: boolean) => publishTools(listingKey, next)] as const
}

const cornerButton = "shrink-0 border-white/10 bg-black/35 backdrop-blur-md hover:bg-black/55"

export function ListingToolsButton({ listingKey }: { listingKey: string }) {
  const [open, setOpen] = useToolsOpen(listingKey)
  return (
    <Button
      variant="outline"
      size="icon"
      className={cornerButton}
      aria-expanded={open}
      aria-label={open ? "Hide search and filters" : "Show search and filters"}
      onClick={() => setOpen(!open)}
    >
      <ChevronUp className={`size-4 transition-transform duration-200 ease-in-out ${open ? "" : "rotate-180"}`} />
    </Button>
  )
}

export function TrackBrowse({
  tracks,
  currentId,
  onOpen,
  actions,
  reorder,
  empty,
  manualSort = false,
  listingKey = "library",
  selectedIds,
  onSelectVisible,
  contextActions,
}: {
  tracks: Track[]
  currentId: string | null
  onOpen: (visible: Track[], index: number) => void
  actions?: (track: Track) => ReactNode
  reorder?: (track: Track) => ReactNode
  empty?: ReactNode
  manualSort?: boolean
  listingKey?: string
  selectedIds?: string[]
  onSelectVisible?: (ids: string[], selected: boolean) => void
  contextActions?: (track: Track) => Array<{ label: string; icon?: ReactNode; onSelect: () => void }>
}) {
  const chrome = readChrome(listingKey)
  const [mode, setMode] = useState<Mode>(chrome.mode)
  const [size, setSize] = useState(chrome.size)
  const [query, setQuery] = useState("")
  const [menu, setMenu] = useState<{ track: Track; x: number; y: number } | null>(null)
  const [filter, setFilter] = useState<Filter>(chrome.filter)
  const [sort, setSort] = useState<Sort>(chrome.sort === "manual" && !manualSort ? "title" : manualSort && chrome.sort === "title" && !localStorage.getItem(`orfeus-listing-${listingKey}`) ? "manual" : chrome.sort)
  const [toolsOpen] = useToolsOpen(listingKey)

  useEffect(() => {
    writeChrome(listingKey, { mode, size, filter, sort })
  }, [filter, listingKey, mode, size, sort])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = tracks.filter((track) => {
      if (needle && !`${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(needle)) return false
      if (filter === "lyrics") return track.hasLyrics || track.lyrics.trim().length > 0
      if (filter === "cover") return !track.coverPath
      if (filter === "missing") return track.missing
      return true
    })
    if (sort === "manual") return filtered
    return [...filtered].sort((left, right) => {
      if (sort === "duration") return left.durationMs - right.durationMs
      if (sort === "size") return (left.sizeBytes ?? 0) - (right.sizeBytes ?? 0)
      if (sort === "added") return right.addedAt - left.addedAt
      const a = sort === "artist" ? left.artist : sort === "album" ? left.album : left.title
      const b = sort === "artist" ? right.artist : sort === "album" ? right.album : right.title
      return a.localeCompare(b, "pt")
    })
  }, [filter, query, sort, tracks])

  const cover = Math.round(52 + size * 0.48)
  const card = Math.round(148 + size * 1.2)
  const pageSize = mode === "list" ? 30 : 18
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const [page, setPage] = useState(0)
  const safePage = Math.min(page, pages - 1)
  const pageStart = safePage * pageSize
  const pageTracks = visible.slice(pageStart, pageStart + pageSize)
  const rootRef = useRef<HTMLDivElement>(null)
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setPage(0)
  }, [filter, listingKey, mode, query, sort])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener("click", close)
    window.addEventListener("keydown", close)
    return () => {
      window.removeEventListener("click", close)
      window.removeEventListener("keydown", close)
    }
  }, [menu])

  useEffect(() => {
    const node = rootRef.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      if (!event.altKey) return
      event.preventDefault()
      setSize((current) => Math.min(100, Math.max(0, current + (event.deltaY > 0 ? -6 : 6))))
    }
    node.addEventListener("wheel", onWheel, { passive: false })
    return () => node.removeEventListener("wheel", onWheel)
  }, [])

  function openMenu(track: Track, event: MouseEvent) {
    if (!contextActions) return
    event.preventDefault()
    const x = Math.min(event.clientX, window.innerWidth - 200)
    const y = Math.min(event.clientY, window.innerHeight - 220)
    setMenu({ track, x, y })
  }

  function changePage(next: number) {
    setPage(next)
    scroller?.scrollTo({ top: 0 })
  }

  const playing = usePlayer((state) => state.playing)
  const { followPlayingCover } = useAppearance()
  const actionSlot = Boolean(actions || (reorder && sort === "manual"))
  const columns = actionSlot ? "auto minmax(0,1fr) auto auto" : "auto minmax(0,1fr) auto"

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      <div className={`tools-collapse ${toolsOpen ? "is-open" : ""}`}>
        <div className="tools-collapse-inner" inert={toolsOpen ? undefined : true}>
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3 sm:px-6">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search tracks" maxLength={80} className="w-44" />
        <select value={filter} onChange={(event) => setFilter(event.target.value as Filter)} aria-label="Filter" className={selectClass}>
          <option value="all">All</option>
          <option value="lyrics">With lyrics</option>
          <option value="cover">Missing cover</option>
          <option value="missing">Missing file</option>
        </select>
        <select value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label="Sort" className={selectClass}>
          {manualSort ? <option value="manual">Playlist order</option> : null}
          <option value="title">Title</option>
          <option value="artist">Artist</option>
          <option value="album">Album</option>
          <option value="duration">Duration</option>
          <option value="size">File size</option>
          <option value="added">Recently added</option>
        </select>
        <label className="flex min-w-36 flex-1 items-center gap-2 text-sm text-muted-foreground">
          Size
          <Slider max={100} value={[size]} onValueChange={([value]) => setSize(value ?? 0)} aria-label="Listing size" />
        </label>
        <Button variant={mode === "list" ? "secondary" : "outline"} size="icon" aria-label="List" onClick={() => setMode("list")}>
          <List className="size-5" />
        </Button>
        <Button variant={mode === "cards" ? "secondary" : "outline"} size="icon" aria-label="Cards" onClick={() => setMode("cards")}>
          <LayoutGrid className="size-5" />
        </Button>
        <Button
          variant={followPlayingCover ? "secondary" : "outline"}
          size="icon"
          aria-pressed={followPlayingCover}
          aria-label={followPlayingCover ? "Stop matching the background to the playing cover" : "Match the background to the playing cover"}
          title={followPlayingCover ? "Stop matching the background to the playing cover" : "Match the background to the playing cover"}
          onClick={() => writeFollowPlayingCover(!followPlayingCover)}
        >
          <Image className="size-5" />
        </Button>
        {onSelectVisible ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 cursor-pointer"
              checked={visible.length > 0 && visible.every((track) => selectedIds?.includes(track.id))}
              onChange={(event) => onSelectVisible(visible.map((track) => track.id), event.target.checked)}
              aria-label="Select all tracks"
            />
            All
          </label>
        ) : null}
          </div>
        </div>
      </div>
      {visible.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center">{empty ?? <p className="text-base text-muted-foreground">No tracks match this filter.</p>}</div>
      ) : mode === "list" ? (
        <ul ref={setScroller} data-wheel-scroll="" className={`min-h-0 flex-1 space-y-1 overflow-auto px-4 pb-4 ${toolsOpen ? "pt-4" : "pt-1"}`}>
          {pageTracks.map((track, offset) => {
            const index = pageStart + offset
            return (
            <li key={track.id}>
              <div
                className={`track-row relative grid cursor-pointer gap-x-3 gap-y-1 overflow-hidden rounded-2xl px-3 py-2 text-left ${currentId === track.id ? "is-current" : ""} ${isRecent(track.addedAt) && currentId !== track.id ? "ring-1 ring-gold/35" : ""}`}
                style={{ gridTemplateColumns: columns }}
                onClick={() => onOpen(visible, index)}
                onContextMenu={(event) => openMenu(track, event)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onOpen(visible, index)
                }}
                role="button"
                tabIndex={0}
              >
                <Cover path={track.coverPath} className={`relative self-center rounded ${currentId === track.id ? "ring-2 ring-white" : ""}`} style={{ width: cover, height: cover }} />
                <span className="relative min-w-0 self-center">
                  <span className={`block truncate ${size > 60 ? "text-lg" : "text-base"}`}>{isRecent(track.addedAt) ? <span className={newTag}>New</span> : null}{track.title}</span>
                  {Math.abs(track.gain - 1) > 0.02 ? <span className="text-xs text-muted-foreground">{Math.round(track.gain * 100)}%</span> : null}
                  <span className="block truncate text-sm text-muted-foreground">
                    {artistLabel(track.artist)}
                    {track.album ? ` · ${track.album}` : ""}
                    {track.missing ? " · missing file" : ""}
                  </span>
                  <span className="block truncate text-xs text-white/45" title={track.path}>{sourceLabel(track)}</span>
                </span>
                <span className="relative flex items-center justify-end gap-2 self-center text-right text-sm text-muted-foreground tabular-nums">
                  {currentId === track.id && playing ? <EqBars /> : null}
                  <span>
                    {formatDuration(track.durationMs)}
                    <span className="block">{formatBytes(track.sizeBytes)}</span>
                  </span>
                </span>
                {actionSlot ? (
                  <span className="relative flex items-center gap-1 self-center" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    {actions?.(track)}
                    {sort === "manual" ? reorder?.(track) : null}
                  </span>
                ) : null}
              </div>
            </li>
            )
          })}
        </ul>
      ) : (
        <ul ref={setScroller} data-wheel-scroll="" className={`min-h-0 flex-1 overflow-auto px-4 pb-4 ${toolsOpen ? "pt-4" : "pt-1"}`} style={{ display: "grid", gap: 12, gridTemplateColumns: `repeat(auto-fill, minmax(${card}px, 1fr))`, alignContent: "start" }}>
          {pageTracks.map((track, offset) => {
            const index = pageStart + offset
            return (
            <li key={track.id}>
              <div
                className={`track-row relative cursor-pointer rounded-2xl p-2 ${currentId === track.id ? "is-current" : ""} ${isRecent(track.addedAt) && currentId !== track.id ? "ring-1 ring-gold/35" : ""}`}
                onClick={() => onOpen(visible, index)}
                onContextMenu={(event) => openMenu(track, event)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onOpen(visible, index)
                }}
                role="button"
                tabIndex={0}
              >
                <div className="relative">
                  <Cover path={track.coverPath} className={`aspect-square w-full rounded-xl ${currentId === track.id ? "ring-2 ring-white" : ""}`} />
                  {actions || (reorder && sort === "manual") ? (
                    <span className="absolute top-2 right-2 flex items-center gap-1 rounded-md bg-background/80 py-1 pr-1 pl-3" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                      {actions?.(track)}
                      {sort === "manual" ? reorder?.(track) : null}
                    </span>
                  ) : null}
                </div>
                <div className="mt-2 min-w-0">
                  <span className={`block truncate ${size > 60 ? "text-lg" : "text-base"}`}>{isRecent(track.addedAt) ? <span className={newTag}>New</span> : null}{track.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">{artistLabel(track.artist)}</span>
                  <span className="block truncate text-xs text-white/45" title={track.path}>{sourceLabel(track)}</span>
                  <span className="block pr-6 text-sm text-muted-foreground tabular-nums">{formatDuration(track.durationMs)} · {formatBytes(track.sizeBytes)}</span>
                </div>
                {currentId === track.id && playing ? <span className="absolute right-3 bottom-2"><EqBars /></span> : null}
              </div>
            </li>
            )
          })}
        </ul>
      )}
      {visible.length > 0 ? <Pager page={safePage} pages={pages} onPage={changePage} /> : null}
      {menu && contextActions ? (
        <div className="menu-panel fixed z-50 min-w-48 rounded-md p-1" style={{ left: menu.x, top: menu.y }} onClick={(event) => event.stopPropagation()}>
          {contextActions(menu.track).map((action) => (
            <button key={action.label} type="button" className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-left text-base hover:bg-accent" onClick={() => { action.onSelect(); setMenu(null) }}>
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function EqBars() {
  return (
    <span className="eq-bars" aria-label="Playing">
      <span />
      <span />
      <span />
    </span>
  )
}
