import { ChevronLeft, ChevronRight, Star, Trash2, X } from "lucide-react"
import { useEffect, useMemo, useState, type CSSProperties, type DragEvent } from "react"
import { FittedImage } from "@/components/Cover"
import { Pager } from "@/components/Pager"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { appIconPath, builtinBackgroundId, forgetFavorite, isAppIcon, isBuiltinBackground, publicAsset, toggleFavorite, useAppearance, writeBackground } from "@/lib/appearance"
import { ImageAdjuster } from "@/features/ImageAdjuster"
import { imageFileFromList, isImagePath, keepBackground, keepBackgroundFile, watchCoverDrop } from "@/lib/covers"
import { loadCover, localCoverUrl } from "@/lib/media"
import type { SavedCover } from "@/lib/types"
import { useSectionReady } from "@/lib/section"
import { cn, message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"

const builtinCover: SavedCover = {
  path: builtinBackgroundId,
  uses: 0,
  label: "Orpheus and Eurydice",
  addedAt: 0,
  holders: [],
}

const appIconCover: SavedCover = {
  path: appIconPath,
  uses: 0,
  label: "Orfeus",
  addedAt: 0,
  holders: [],
}

const bundledCovers = [builtinCover, appIconCover]

function isBundledCover(path: string) {
  return isBuiltinBackground(path) || isAppIcon(path)
}

export function CoverGallery() {
  const refresh = useLibrary((state) => state.refresh)
  const [covers, setCovers] = useState<SavedCover[]>([])
  const [ready, setReady] = useState(false)
  const [viewing, setViewing] = useState<number | null>(null)
  const [pending, setPending] = useState<SavedCover | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [adjustPath, setAdjustPath] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [order, setOrder] = useState<"newest" | "oldest" | "used">("newest")
  const { background, favorites } = useAppearance()
  useSectionReady(ready)
  const shown = useMemo(() => {
    const next = [...covers]
    if (order === "used") next.sort((left, right) => right.uses - left.uses || right.addedAt - left.addedAt)
    else next.sort((left, right) => (order === "newest" ? right.addedAt - left.addedAt : left.addedAt - right.addedAt))
    const pinned = new Set(favorites)
    const favoriteCovers = next.filter((cover) => pinned.has(cover.path))
    const rest = next.filter((cover) => !pinned.has(cover.path))
    const pinnedBundled = bundledCovers.filter((cover) => pinned.has(cover.path))
    const openBundled = bundledCovers.filter((cover) => !pinned.has(cover.path))
    return [...pinnedBundled, ...favoriteCovers, ...openBundled, ...rest]
  }, [covers, favorites, order])
  const pageSize = 24
  const pages = Math.max(1, Math.ceil(shown.length / pageSize))
  const [page, setPage] = useState(0)
  const safePage = Math.min(page, pages - 1)
  const pageStart = safePage * pageSize
  const pageCovers = shown.slice(pageStart, pageStart + pageSize)

  useEffect(() => {
    setPage(0)
  }, [order])

  useEffect(() => {
    if (!api.desktop()) {
      setReady(true)
      return
    }
    let alive = true
    void api.listCovers().then(
      (next) => {
        if (!alive) return
        setCovers(next)
        setReady(true)
      },
      (error: unknown) => {
        if (!alive) return
        useLibrary.setState({ error: message(error) })
        setReady(true)
      },
    )
    return () => {
      alive = false
    }
  }, [])

  function remember(path: string) {
    setCovers((current) => {
      if (current.some((cover) => cover.path === path)) return current
      return [{ path, uses: 0, label: "Saved image", addedAt: Math.floor(Date.now() / 1000), holders: [] }, ...current]
    })
  }

  useEffect(() => {
    return watchCoverDrop((path) => {
      if (!isImagePath(path)) return
      void keepBackground(path).then(remember).catch((error: unknown) => useLibrary.setState({ error: message(error) }))
    })
  }, [])

  function dropPicture(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    setDragging(false)
    const file = imageFileFromList(event.dataTransfer.files)
    if (!file) return
    void keepBackgroundFile(file).then(remember).catch((error: unknown) => useLibrary.setState({ error: message(error) }))
  }

  const current = viewing == null ? null : shown[viewing]

  useEffect(() => {
    if (viewing == null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewing(null)
      if (event.key === "ArrowRight") setViewing((index) => (index == null ? index : (index + 1) % shown.length))
      if (event.key === "ArrowLeft") setViewing((index) => (index == null ? index : (index - 1 + shown.length) % shown.length))
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [shown.length, viewing])

  async function removeCover() {
    if (!pending || removing || isBundledCover(pending.path)) return
    setRemoving(true)
    try {
      await api.deleteCover(pending.path)
      const next = shown.filter((cover) => cover.path !== pending.path && !isBundledCover(cover.path))
      setCovers(next)
      setViewing((index) => {
        if (index == null) return index
        if (next.length === 0) return null
        return Math.min(index, next.length - 1)
      })
      setPending(null)
      if (pending.path === background) writeBackground(builtinBackgroundId)
      forgetFavorite(pending.path)
      await refresh()
    } catch (error) {
      useLibrary.setState({ error: message(error) })
    } finally {
      setRemoving(false)
    }
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col"
      onDragOver={(event) => {
        if (![...event.dataTransfer.types].includes("Files")) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={dropPicture}
    >
      <header className="px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="serif text-2xl sm:text-3xl">Covers</h2>
            <p className="text-base text-muted-foreground">
              {ready ? "Drop or paste a picture to save a copy and use it as the background. The painting stays." : "Opening the gallery…"}
            </p>
          </div>
          <select
            className="h-11 cursor-pointer rounded-md border border-white/10 bg-black px-3 text-base scheme-dark"
            value={order}
            aria-label="Sort covers"
            onChange={(event) => setOrder(event.target.value as "newest" | "oldest" | "used")}
          >
            <option value="newest">Newest added</option>
            <option value="oldest">Oldest added</option>
            <option value="used">Most used</option>
          </select>
        </div>
      </header>
      {dragging ? <p className="px-4 text-sm text-muted-foreground sm:px-6">Drop the picture to save it.</p> : null}
      {!ready ? null : (
        <ul data-wheel-scroll="" className="grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] content-start gap-3 overflow-auto px-4 pb-6 sm:px-6">
          {pageCovers.map((cover, offset) => {
            const index = pageStart + offset
            const locked = isBundledCover(cover.path)
            const active = isBuiltinBackground(cover.path) ? isBuiltinBackground(background) : background === cover.path
            const favorite = favorites.includes(cover.path)
            return (
            <li key={cover.path}>
              <div className={`relative rounded-xl ${active ? "ring-2 ring-primary" : ""}`}>
                <button
                  type="button"
                  aria-label={favorite ? `Remove ${cover.label} from favorites` : `Pin ${cover.label}`}
                  className="absolute top-2 left-2 z-10 cursor-pointer rounded-md bg-black/70 p-1.5 text-white"
                  onClick={() => {
                    const pinned = toggleFavorite(cover.path)
                    if (pinned) setPage(0)
                  }}
                >
                  <Star className={`size-4 ${favorite ? "fill-amber-200 text-amber-200" : ""}`} />
                </button>
                <button type="button" className="w-full cursor-pointer text-left" onClick={() => setViewing(index)}>
                  <LocalCover path={cover.path} className="aspect-square w-full rounded-xl" />
                  <span className="mt-2 block truncate px-1 text-sm">{cover.label}</span>
                  <span className="block truncate px-1 pb-2 text-xs text-muted-foreground">{isBuiltinBackground(cover.path) ? "Default background" : isAppIcon(cover.path) ? "App icon" : cover.uses === 1 ? "1 use" : `${cover.uses} uses`}</span>
                </button>
                {locked ? null : (
                <button
                  type="button"
                  aria-label={`Delete ${cover.label}`}
                  className="absolute top-2 right-2 cursor-pointer rounded-md bg-black/70 p-1.5 text-white"
                  onClick={() => setPending(cover)}
                >
                  <Trash2 className="size-4" />
                </button>
                )}
              </div>
            </li>
            )
          })}
        </ul>
      )}
      {ready && pages > 1 ? <Pager page={safePage} pages={pages} onPage={setPage} /> : null}
      {current && viewing != null ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4" onClick={() => setViewing(null)}>
          <button type="button" className="absolute top-4 right-4 cursor-pointer rounded-md p-2 text-white" aria-label="Close" onClick={() => setViewing(null)}>
            <X className="size-6" />
          </button>
          {shown.length > 1 ? (
            <button
              type="button"
              className="absolute left-3 cursor-pointer rounded-full bg-black/50 p-3 text-white sm:left-6"
              aria-label="Previous cover"
              onClick={(event) => {
                event.stopPropagation()
                setViewing((index) => (index == null ? index : (index - 1 + shown.length) % shown.length))
              }}
            >
              <ChevronLeft className="size-6" />
            </button>
          ) : null}
          <figure key={current.path} className="cover-view flex max-h-full max-w-3xl flex-col items-center" onClick={(event) => event.stopPropagation()}>
            <div className="overflow-hidden rounded-2xl">
              <LocalCover
                path={current.path}
                eager
                className={`cover-drift object-contain ${isAppIcon(current.path) ? "size-[min(70vh,78vw)]" : "max-h-[72vh] w-auto max-w-[min(72vh,80vw)]"}`}
              />
            </div>
            <figcaption className="mt-4 text-center">
              <p className="serif text-2xl">{current.label}</p>
              <p className="text-sm text-muted-foreground">{isBuiltinBackground(current.path) ? "The original painting. It stays in the app." : isAppIcon(current.path) ? "The app icon. It stays in the app." : current.uses === 1 ? "Used once" : `Used ${current.uses} times`}</p>
              <div className="mt-3 flex justify-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const pinned = toggleFavorite(current.path)
                    if (pinned) setPage(0)
                  }}
                >
                  <Star className={`size-4 ${favorites.includes(current.path) ? "fill-amber-200 text-amber-200" : ""}`} />
                  {favorites.includes(current.path) ? "Favorited" : "Favorite"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setAdjustPath(current.path); setAdjusting(true) }}>Adjust</Button>
                <Button size="sm" onClick={() => writeBackground(current.path)}>
                  {(isBuiltinBackground(current.path) ? isBuiltinBackground(background) : background === current.path) ? "Current background" : "Use as background"}
                </Button>
                {isBundledCover(current.path) ? null : (
                  <Button variant="pigment" size="sm" onClick={() => setPending(current)}>
                    <Trash2 className="size-4" />
                    Delete
                  </Button>
                )}
              </div>
            </figcaption>
          </figure>
          {shown.length > 1 ? (
            <button
              type="button"
              className="absolute right-3 cursor-pointer rounded-full bg-black/50 p-3 text-white sm:right-6"
              aria-label="Next cover"
              onClick={(event) => {
                event.stopPropagation()
                setViewing((index) => (index == null ? index : (index + 1) % shown.length))
              }}
            >
              <ChevronRight className="size-6" />
            </button>
          ) : null}
        </div>
      ) : null}
      <ImageAdjuster
        open={adjusting}
        source={adjustPath}
        mode="background"
        onOpenChange={setAdjusting}
        onSave={async (path) => { await keepBackground(path) }}
      />
      <Dialog open={pending != null} onOpenChange={(open) => !open && !removing && setPending(null)}>
        <DialogContent className="w-[min(28rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Delete this cover?</DialogTitle>
          </DialogHeader>
          {pending && pending.holders.length > 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">This image is used by:</p>
              <ul className="max-h-52 space-y-2 overflow-auto pr-1">
                {pending.holders.map((holder) => (
                  <li key={`${holder.kind}-${holder.id}`} className="text-sm">
                    <span className="block truncate">{holder.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{holder.kind === "playlist" ? "Playlist" : holder.detail || "Track"}</span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted-foreground">Deleting it removes the cover from every track and playlist in this list.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing in the library is using this image.</p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" disabled={removing} onClick={() => setPending(null)}>Cancel</Button>
            <Button variant="pigment" disabled={removing} onClick={() => void removeCover()}>{removing ? "Deleting…" : "Delete"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function LocalCover({ path, className, style, eager }: { path: string; className?: string; style?: CSSProperties; eager?: boolean }) {
  const bundled = publicAsset(path)
  const direct = bundled || localCoverUrl(path)
  const [src, setSrc] = useState<string | null>(direct)
  const [triedFile, setTriedFile] = useState(false)

  useEffect(() => {
    setSrc(bundled || localCoverUrl(path))
    setTriedFile(false)
  }, [bundled, path])

  if (!src) {
    return <div className={cn("bg-[#111111]", className)} style={style} />
  }

  return (
    <FittedImage
      src={src}
      eager={eager}
      className={className}
      style={style}
      onError={() => {
        if (bundled || triedFile) {
          setSrc(null)
          return
        }
        setTriedFile(true)
        void loadCover(path).then(
          (url) => setSrc(url),
          () => setSrc(null),
        )
      }}
    />
  )
}
