import { Disc3 } from "lucide-react"
import { useEffect, useState, type CSSProperties } from "react"
import { publicAsset } from "@/lib/appearance"
import { loadCover, localCoverUrl, mediaUrl } from "@/lib/media"
import { cn } from "@/lib/utils"

export function Cover({ path, className, style, eager = false }: { path: string | null; className?: string; style?: CSSProperties; eager?: boolean }) {
  const direct = publicAsset(path) || mediaUrl(path) || localCoverUrl(path)
  const [src, setSrc] = useState<string | null>(direct)
  const [triedFile, setTriedFile] = useState(false)

  useEffect(() => {
    setSrc(direct)
    setTriedFile(false)
  }, [direct, path])

  if (!src) return <EmptyCover className={className} style={style} />
  return (
    <FittedImage
      src={src}
      eager={eager}
      className={className}
      style={style}
      onError={() => {
        if (!path || publicAsset(path) || mediaUrl(path) || triedFile) {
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

