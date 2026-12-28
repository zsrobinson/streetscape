import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { snapHeight, type Snap } from './snap'

/**
 * The panel on a phone. It rests at three heights, and the map stays live above it. Drag it by its
 * top; the content scrolls on its own.
 */
export function BottomSheet({ snap, onSnap, scrollKey, footer, children }: { snap: Snap; onSnap: (s: Snap) => void; scrollKey: string; footer?: ReactNode; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [vh, setVh] = useState(() => window.innerHeight)
  const drag = useRef<{ y: number; h: number; at: number; t: number; v: number; moved: boolean } | null>(null)
  useEffect(() => {
    const on = () => setVh(window.innerHeight)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [scrollKey])
  const height = snapHeight(snap, vh)
  const down = (e: PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest('button, a, input')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { y: e.clientY, h: height, at: e.clientY, t: e.timeStamp, v: 0, moved: false }
    el.current!.style.transition = 'none'
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    if (Math.abs(e.clientY - d.y) > 4) d.moved = true
    d.v = d.v * 0.5 + ((e.clientY - d.at) / Math.max(1, e.timeStamp - d.t)) * 0.5
    d.at = e.clientY
    d.t = e.timeStamp
    el.current!.style.height = `${Math.max(90, Math.min(vh - 60, d.h + d.y - e.clientY))}px`
  }
  const up = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    el.current!.style.transition = ''
    const stops: Snap[] = ['low', 'mid', 'high']
    // a tap on the handle steps up; a flick carries on to the next stop
    const h = d.h + d.y - d.at - d.v * 160
    const next = d.moved ? stops.reduce((a, b) => (Math.abs(snapHeight(b, vh) - h) < Math.abs(snapHeight(a, vh) - h) ? b : a)) : snap === 'low' ? 'mid' : 'low'
    el.current!.style.height = `${snapHeight(next, vh)}px`
    onSnap(next)
  }
  return (
    <aside
      ref={el}
      aria-label="Design panel"
      className="absolute inset-x-0 bottom-0 z-40 mx-auto flex max-w-2xl flex-col rounded-t-3xl bg-background shadow-[0_-6px_30px_rgb(20_50_35/.18)] ring-1 ring-foreground/5 transition-[height] duration-300 ease-[cubic-bezier(.2,.9,.3,1)]"
      style={{ height }}
    >
      <div className="flex h-7 shrink-0 cursor-grab touch-none items-center justify-center" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <button
          type="button"
          className="sr-only"
          onClick={() => onSnap(snap === 'high' ? 'low' : snap === 'mid' ? 'high' : 'mid')}
        >
          {snap === 'high' ? 'Shrink panel' : 'Expand panel'}
        </button>
        <span className="h-1.5 w-11 rounded-full bg-foreground/20" />
      </div>
      <div
        ref={body}
        className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6', !footer && 'pb-[max(1.5rem,env(safe-area-inset-bottom))]')}
        onFocusCapture={() => snap === 'low' && (document.activeElement as HTMLElement | null)?.matches(':focus-visible') && onSnap('mid')}
      >
        {children}
      </div>
      {footer}
    </aside>
  )
}
