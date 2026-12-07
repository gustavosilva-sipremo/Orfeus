import { Disc3 } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { loadCover, mediaUrl } from "@/lib/media"
import { cn } from "@/lib/utils"

export function Cover({ path, className, style }: { path: string | null; className?: string; style?: CSSProperties }) {
  const direct = mediaUrl(path)
  const [src, setSrc] = useState<string | null>(direct)

  useEffect(() => {
    if (!path || direct) {
      setSrc(direct)
      return
    }
    let alive = true
    setSrc(null)
    void loadCover(path).then(
      (url) => {
        if (alive) setSrc(url)
      },
      () => {
        if (alive) setSrc(null)
      },
    )
    return () => {
      alive = false
    }
  }, [path, direct])

  if (!src) return <EmptyCover className={className} style={style} />
  return <FittedImage src={src} className={className} style={style} onError={() => setSrc(null)} />
}

export function FittedImage({
  src,
  className,
  style,
  onError,
  eager,
}: {
  src: string
  className?: string
  style?: CSSProperties
  onError?: () => void
  eager?: boolean
}) {
  return (
    <img
      src={src}
      alt=""
      decoding="async"
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : "low"}
      className={cn("object-cover", className)}
      style={style}
      onError={onError}
    />
  )
}

function EmptyCover({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div className={cn("flex items-center justify-center bg-[#111111] text-white/75", className)} style={style}>
      <Disc3 className="size-[52%]" strokeWidth={1.25} aria-hidden />
    </div>
  )
}

