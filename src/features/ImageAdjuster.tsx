import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw } from "lucide-react"
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Slider } from "@/components/ui/slider"
import { publicAsset } from "@/lib/appearance"
import { stageImageFile } from "@/lib/covers"
import { loadCover, mediaUrl } from "@/lib/media"
import { message } from "@/lib/utils"

type Mode = "cover" | "background"

type Place = {
  x: number
  y: number
  scale: number
  rotate: number
  flipX: boolean
  flipY: boolean
}

const initialPlace: Place = { x: 0, y: 0, scale: 1, rotate: 0, flipX: false, flipY: false }

function frameSize(mode: Mode) {
  if (mode === "cover") return { w: 360, h: 360 }
  const ratio = window.innerWidth / Math.max(window.innerHeight, 1)
  if (ratio >= 1) return { w: 420, h: Math.max(140, Math.round(420 / ratio)) }
  return { w: Math.max(140, Math.round(420 * ratio)), h: 420 }
}

function exportSize(mode: Mode, frame: { w: number; h: number }) {
  if (mode === "cover") return { w: 1400, h: 1400 }
  const long = Math.max(frame.w, frame.h)
  const scale = 1920 / long
  return { w: Math.max(1, Math.round(frame.w * scale)), h: Math.max(1, Math.round(frame.h * scale)) }
}

function paint(ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number, place: Place) {
  const iw = image.naturalWidth || image.width
  const ih = image.naturalHeight || image.height
  ctx.fillStyle = "#000000"
  ctx.fillRect(0, 0, width, height)
  if (!iw || !ih) return
  ctx.save()
  ctx.translate(width / 2 + place.x, height / 2 + place.y)
  ctx.rotate((place.rotate * Math.PI) / 180)
  ctx.scale(place.flipX ? -1 : 1, place.flipY ? -1 : 1)
  const cover = Math.max(width / iw, height / ih)
  ctx.drawImage(image, (-iw * cover * place.scale) / 2, (-ih * cover * place.scale) / 2, iw * cover * place.scale, ih * cover * place.scale)
  ctx.restore()
}

async function editableUrl(source: string) {
  const direct = publicAsset(source) || mediaUrl(source)
  if (direct && (direct.startsWith("/") || direct.startsWith("data:") || direct.startsWith("blob:"))) return direct
  const loaded = await loadCover(source)
  if (!loaded) throw new Error("The image could not be opened.")
  return loaded
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("The image could not be opened."))
    image.src = url
  })
}

export function ImageAdjuster({
  open,
  source,
  mode,
  onOpenChange,
  onSave,
}: {
  open: boolean
  source: string | null
  mode: Mode
  onOpenChange: (open: boolean) => void
  onSave: (path: string) => void | Promise<void>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const drag = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null)
  const [place, setPlace] = useState<Place>(initialPlace)
  const [frame, setFrame] = useState(() => frameSize(mode))
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setPlace(initialPlace)
    setError(null)
    setReady(false)
    imageRef.current = null
    const nextFrame = frameSize(mode)
    setFrame(nextFrame)
    if (!source) return
    let alive = true
    void editableUrl(source)
      .then(loadImage)
      .then((image) => {
        if (!alive) return
        imageRef.current = image
        setReady(true)
      })
      .catch((reason: unknown) => {
        if (alive) setError(message(reason))
      })
    return () => {
      alive = false
    }
  }, [mode, open, source])

  useEffect(() => {
    const canvas = canvasRef.current
    const image = imageRef.current
    if (!canvas || !image || !ready) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(frame.w * dpr)
    canvas.height = Math.round(frame.h * dpr)
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    paint(ctx, image, canvas.width, canvas.height, { ...place, x: place.x * dpr, y: place.y * dpr })
  }, [frame.h, frame.w, place, ready])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !open) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const step = event.deltaY > 0 ? -0.06 : 0.06
      setPlace((current) => ({ ...current, scale: Math.min(4, Math.max(0.4, current.scale + step)) }))
    }
    canvas.addEventListener("wheel", onWheel, { passive: false })
    return () => canvas.removeEventListener("wheel", onWheel)
  }, [open, ready])

  function move(event: ReactPointerEvent<HTMLCanvasElement>) {
    const current = drag.current
    if (!current) return
    setPlace((place) => ({
      ...place,
      x: current.originX + event.clientX - current.x,
      y: current.originY + event.clientY - current.y,
    }))
  }

  async function save() {
    const image = imageRef.current
    if (!image || busy) return
    setBusy(true)
    setError(null)
    try {
      const size = exportSize(mode, frame)
      const canvas = document.createElement("canvas")
      canvas.width = size.w
      canvas.height = size.h
      const ctx = canvas.getContext("2d")
      if (!ctx) throw new Error("The image could not be saved.")
      const scale = size.w / frame.w
      paint(ctx, image, size.w, size.h, { ...place, x: place.x * scale, y: place.y * scale })
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
      if (!blob) throw new Error("The image could not be saved.")
      const path = await stageImageFile(new File([blob], "adjusted.png", { type: "image/png" }))
      await onSave(path)
      onOpenChange(false)
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent wide className="w-[min(52rem,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>{mode === "cover" ? "Adjust cover" : "Adjust background"}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          <canvas
            ref={canvasRef}
            width={frame.w}
            height={frame.h}
            className="max-w-full cursor-grab touch-none rounded-xl border border-white/15 active:cursor-grabbing"
            style={{ width: frame.w, height: frame.h }}
            aria-label={mode === "cover" ? "Cover crop" : "Background crop"}
            data-adjust-zoom=""
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = { x: event.clientX, y: event.clientY, originX: place.x, originY: place.y }
            }}
            onPointerMove={move}
            onPointerUp={() => { drag.current = null }}
            onPointerCancel={() => { drag.current = null }}
          />
          {!ready && !error ? <p className="text-sm text-muted-foreground">Opening the image…</p> : null}
          {error ? <p className="text-sm text-red-300">{error}</p> : null}
          <label className="flex w-full items-center gap-3 text-sm text-muted-foreground">
            Size
            <Slider max={400} min={40} value={[Math.round(place.scale * 100)]} onValueChange={([value]) => setPlace((current) => ({ ...current, scale: (value ?? 100) / 100 }))} aria-label="Image size" />
            <span className="w-12 text-right tabular-nums">{Math.round(place.scale * 100)}%</span>
          </label>
          <label className="flex w-full items-center gap-3 text-sm text-muted-foreground">
            Rotate
            <Slider max={180} min={-180} value={[place.rotate]} onValueChange={([value]) => setPlace((current) => ({ ...current, rotate: value ?? 0 }))} aria-label="Image rotation" />
            <span className="w-12 text-right tabular-nums">{place.rotate}°</span>
          </label>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPlace((current) => ({ ...current, rotate: Math.max(-180, current.rotate - 90) }))}>
              <RotateCcw className="size-4" />
              −90°
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPlace((current) => ({ ...current, rotate: Math.min(180, current.rotate + 90) }))}>
              <RotateCw className="size-4" />
              +90°
            </Button>
            <Button variant={place.flipX ? "secondary" : "outline"} size="sm" onClick={() => setPlace((current) => ({ ...current, flipX: !current.flipX }))}>
              <FlipHorizontal2 className="size-4" />
              Flip horizontal
            </Button>
            <Button variant={place.flipY ? "secondary" : "outline"} size="sm" onClick={() => setPlace((current) => ({ ...current, flipY: !current.flipY }))}>
              <FlipVertical2 className="size-4" />
              Flip vertical
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPlace(initialPlace)}>Reset</Button>
          </div>
          <div className="flex w-full justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button disabled={!ready || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
