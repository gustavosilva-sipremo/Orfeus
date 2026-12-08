import { useEffect, useState } from "react"
import { appIconPath, builtinBackground, builtinBackgroundId } from "@/lib/appearance"
import { Cover } from "@/components/Cover"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import * as api from "@/lib/api"
import { stageAppIcon } from "@/lib/covers"
import type { SavedCover } from "@/lib/types"
import { message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"

export function CoverPicker({ open, onOpenChange, onPick, title = "Saved covers", includeDefault = false }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (path: string) => void; title?: string; includeDefault?: boolean }) {
  const [covers, setCovers] = useState<SavedCover[]>([])

  useEffect(() => {
    if (!open || !api.desktop()) return
    let alive = true
    void api.listCovers().then(
      (next) => {
        if (alive) setCovers(next)
      },
      (error: unknown) => {
        if (alive) useLibrary.setState({ error: message(error) })
      },
    )
    return () => {
      alive = false
    }
  }, [open])

  function choose(path: string) {
    const finish = path === appIconPath ? stageAppIcon() : Promise.resolve(path)
    void finish.then(
      (source) => {
        onPick(source)
        onOpenChange(false)
      },
      (error: unknown) => useLibrary.setState({ error: message(error) }),
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(44rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {covers.length === 0 && !includeDefault ? <p className="text-sm text-muted-foreground">No saved covers yet. Paste or drop an image, or choose a file. The app icon is always here.</p> : null}
        <div data-wheel-scroll="" className="grid max-h-[min(28rem,60vh)] grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2 overflow-auto pr-1">
          {includeDefault ? (
            <button
              type="button"
              className="cursor-pointer rounded-lg p-1 text-left hover:bg-white/10"
              title="Orpheus and Eurydice"
              onClick={() => choose(builtinBackgroundId)}
            >
              <img src={builtinBackground} alt="" className="aspect-square w-full rounded-md object-cover" />
              <span className="mt-1 block truncate text-xs text-muted-foreground">Orpheus and Eurydice</span>
            </button>
          ) : null}
          <button
            type="button"
            className="cursor-pointer rounded-lg p-1 text-left hover:bg-white/10"
            title="Orfeus"
            onClick={() => choose(appIconPath)}
          >
            <img src={appIconPath} alt="" className="aspect-square w-full rounded-md object-cover" />
            <span className="mt-1 block truncate text-xs text-muted-foreground">Orfeus</span>
          </button>
          {covers.map((cover) => (
            <button
              key={cover.path}
              type="button"
              className="cursor-pointer rounded-lg p-1 text-left hover:bg-white/10"
              title={cover.label}
              onClick={() => choose(cover.path)}
            >
              <Cover path={cover.path} className="aspect-square w-full rounded-md" />
              <span className="mt-1 block truncate text-xs text-muted-foreground">{cover.label}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
