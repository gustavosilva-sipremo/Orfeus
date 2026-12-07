import { useEffect, useRef, useState } from "react"

export function Backdrop({ src, onError }: { src: string; onError?: () => void }) {
  const shown = useRef(src)
  const fail = useRef(onError)
  fail.current = onError
  const [current, setCurrent] = useState(src)
  const [previous, setPrevious] = useState<string | null>(null)
  const [fadeOut, setFadeOut] = useState(false)

  useEffect(() => {
    if (src === shown.current) return
    let cancelled = false
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const reveal = () => {
      if (cancelled) return
      const outgoing = shown.current
      shown.current = src
      setCurrent(src)
      if (reduce || outgoing === src) {
        setPrevious(null)
        setFadeOut(false)
        return
      }
      setPrevious(outgoing)
      setFadeOut(false)
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) setFadeOut(true)
        })
      })
    }
    const image = new Image()
    image.decoding = "async"
    image.onload = reveal
    image.onerror = () => {
      if (!cancelled) fail.current?.()
    }
    image.src = src
    return () => {
      cancelled = true
    }
  }, [src])

  return (
    <div className="backdrop-stage pointer-events-none fixed inset-0 -z-10">
      <img src={current} alt="" decoding="async" fetchPriority="high" className="absolute inset-0 h-full w-full object-cover" />
      {previous ? (
        <img
          src={previous}
          alt=""
          decoding="async"
          className="backdrop-fade absolute inset-0 h-full w-full object-cover"
          style={{ opacity: fadeOut ? 0 : 1 }}
          onTransitionEnd={() => {
            setPrevious(null)
            setFadeOut(false)
          }}
        />
      ) : null}
      <div className="backdrop-wash absolute inset-0" />
    </div>
  )
}
