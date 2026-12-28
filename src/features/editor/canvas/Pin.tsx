import { useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import type { Pt } from '@/lib/types'
import { cn } from '@/lib/utils'
import type { Camera } from './camera'

/** Something in ordinary HTML that stays with a spot on the ground at a constant size. */
export function Pin({ camera, at, z, className, inert, children }: { camera: Camera; at: Pt; z?: number; className?: string; inert?: boolean; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null)
  const [x, y] = at
  useLayoutEffect(() => {
    const put = () => {
      const [sx, sy] = camera.toScreen([x, y])
      el.current!.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0)`
    }
    put()
    return camera.onMove(put)
  }, [camera, x, y])
  return (
    <div ref={el} className={cn('absolute top-0 left-0 size-0', inert && 'pointer-events-none', className)} style={{ zIndex: z }}>
      <div className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center">{children}</div>
    </div>
  )
}

const CURSOR = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']
/** The resize cursor closest to a direction on screen, in degrees. */
const cursorFor = (deg: number) => CURSOR[((Math.round(deg / 45) % 4) + 4) % 4]

interface HandleProps {
  camera: Camera
  at: Pt
  label: string
  /** the way it moves, in degrees; free to move anywhere when missing */
  axis?: number
  shape?: 'grip' | 'dot' | 'square' | 'add'
  /** shown beside the handle, on the side `badgeAt` points to */
  badge?: ReactNode
  badgeAt?: Pt
  /** screen pixels to nudge the visible part by, so close neighbours do not overlap */
  onStart: () => void
  onDrag: (p: Pt) => void
  onEnd?: () => void
  onTap?: () => void
  /** arrow keys: +1 or -1 along the axis */
  onNudge?: (by: number) => void
}

/** A thing to drag on the map. The visible part is small; the part that listens is finger-sized. */
export function Handle({ camera, at, label, axis, shape = 'dot', badge, badgeAt, onStart, onDrag, onEnd, onTap, onNudge }: HandleProps) {
  const from = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  const box = useRef<DOMRect | null>(null)
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    box.current = e.currentTarget.closest('[data-stage]')!.getBoundingClientRect()
    const [sx, sy] = camera.toScreen(at)
    // hold the handle where it was grabbed, so it does not jump to the finger
    from.current = { x: e.clientX, y: e.clientY, dx: e.clientX - box.current.left - sx, dy: e.clientY - box.current.top - sy, moved: false }
  }
  const move = (e: PointerEvent) => {
    const f = from.current
    if (!f) return
    e.stopPropagation()
    if (!f.moved) {
      if (Math.hypot(e.clientX - f.x, e.clientY - f.y) < 3) return
      f.moved = true
      onStart()
    }
    onDrag(camera.toWorld(e.clientX - box.current!.left - f.dx, e.clientY - box.current!.top - f.dy))
  }
  const up = (e: PointerEvent) => {
    if (!from.current) return
    e.stopPropagation()
    if (from.current.moved) onEnd?.()
    else onTap?.()
    from.current = null
  }
  return (
    <Pin camera={camera} at={at} z={30}>
      <button
        type="button"
        aria-label={label}
        title={label}
        data-handle
        className="group/handle relative grid size-9 touch-none place-items-center rounded-full outline-none pointer-coarse:size-11"
        style={{ cursor: axis == null ? 'grab' : cursorFor(axis) }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
          if (!by || !onNudge) return
          e.preventDefault()
          e.stopPropagation()
          onNudge(by)
        }}
      >
        <span
          className={cn(
            'block border-2 border-leaf bg-white shadow-md transition-transform duration-100 group-hover/handle:scale-115 group-focus-visible/handle:ring-3 group-focus-visible/handle:ring-ring/60 group-active/handle:scale-125 group-active/handle:bg-primary',
            shape === 'grip' && 'h-6 w-2.5 rounded-full',
            shape === 'dot' && 'size-4 rounded-full',
            shape === 'square' && 'size-4 rounded-[5px]',
            shape === 'add' && 'size-3 rounded-full border-white bg-leaf opacity-80',
          )}
          style={shape === 'grip' && axis != null ? { rotate: `${axis}deg` } : undefined}
        />
        {badge != null && (
          <span
            className="pointer-events-none absolute rounded-full bg-foreground px-1.5 py-0.5 text-[11px] leading-4 font-medium whitespace-nowrap text-background tabular-nums shadow-sm"
            style={{ translate: badgeAt ? `${badgeAt[0] * 30}px ${badgeAt[1] * 24}px` : '0 -24px' }}
          >
            {badge}
          </span>
        )}
      </button>
    </Pin>
  )
}
