import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** How much of the sheet shows when it is down, before the phone's own bottom margin. */
export const peekFor = (screen: number) => Math.round(Math.min(266, screen * 0.36))

/**
 * The phone's bottom sheet. It rests low so the map stays in charge, and slides up on a drag, a tap on its handle, or when
 * focus moves to something below the fold. Not a dialog: the map behind it stays usable.
 */
export default function Sheet({ label, peek, hidden, children }: { label: string; peek: number; hidden: boolean; children: ReactNode }) {
  const root = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [drop, setDrop] = useState(0) // how far down it sits when resting low
  const [pull, setPull] = useState<number | null>(null)
  const grab = useRef<{ y: number; t: number; from: number; moved: boolean } | null>(null)

  useEffect(() => {
    const el = root.current!
    const measure = () => {
      const safe = parseFloat(getComputedStyle(el).paddingBottom) || 0
      setDrop(Math.max(0, el.offsetHeight - peek - safe))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [peek])

  const down = (e: PointerEvent) => {
    if (e.button || (open && body.current!.contains(e.target as Node) && body.current!.scrollTop > 0)) return
    grab.current = { y: e.clientY, t: e.timeStamp, from: open ? 0 : drop, moved: false }
  }
  const move = (e: PointerEvent) => {
    const g = grab.current
    if (!g) return
    const dy = e.clientY - g.y
    if (!g.moved) {
      if (Math.abs(dy) < 6) return
      // an upward drag on an open sheet is a scroll
      if (open && dy < 0) return void (grab.current = null)
      g.moved = true
      root.current!.setPointerCapture(e.pointerId)
    }
    setPull(Math.max(-12, Math.min(drop + 24, g.from + dy)))
  }
  const up = (e: PointerEvent) => {
    const g = grab.current
    grab.current = null
    if (!g?.moved) return
    const speed = (e.clientY - g.y) / Math.max(1, e.timeStamp - g.t)
    setOpen(Math.abs(speed) > 0.4 ? speed < 0 : (pull ?? 0) < drop / 2)
    setPull(null)
    // the click that follows a drag is not a tap
    const eat = (c: MouseEvent) => {
      c.preventDefault()
      c.stopPropagation()
    }
    window.addEventListener('click', eat, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', eat, true), 50)
  }

  const y = pull ?? (open ? 0 : drop)
  return (
    <section
      ref={root}
      aria-label={label}
      inert={hidden}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        grab.current = null
        setPull(null)
      }}
      onFocus={(e) => e.target.matches(':focus-visible') && body.current!.contains(e.target) && setOpen(true)}
      className={cn(
        'absolute inset-x-0 bottom-0 z-20 flex max-h-[calc(100dvh-6.5rem)] flex-col rounded-t-3xl bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_-8px_rgb(20_60_35/0.18)] ring-1 ring-foreground/5',
        pull == null && 'transition-transform duration-300 ease-[cubic-bezier(.2,.9,.3,1)] motion-reduce:transition-none',
      )}
      style={{ transform: hidden ? 'translateY(105%)' : `translateY(${y}px)`, touchAction: open ? undefined : 'none' }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? 'Show less' : 'Show more'}
        onClick={() => setOpen(!open)}
        className="grid h-6 w-full shrink-0 touch-none place-items-center rounded-t-3xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <span className="h-1 w-9 rounded-full bg-foreground/15" />
      </button>
      <div ref={body} className={cn('min-h-0 px-2 pb-5', open ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden')}>
        {children}
      </div>
    </section>
  )
}
