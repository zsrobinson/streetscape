import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import type { Pt } from '@/lib/types'
import type { Camera } from './camera'

interface Options {
  camera: Camera
  el: RefObject<HTMLDivElement | null>
  /** a click or tap that was not a drag */
  onTap: (p: Pt, e: PointerEvent) => void
  onHover: (p: Pt | null, e: PointerEvent) => void
  /** return a drag handler to take over a press on this spot instead of panning */
  grab?: (p: Pt) => { move: (p: Pt) => void; end: () => void } | null
  /** double tap zooms, except while drawing */
  zoomOnDouble: boolean
}

type SafariGesture = Event & { scale: number; clientX: number; clientY: number }

/** Pan, pinch, wheel and tap. Moves the camera directly, never through React. */
export function useGestures({ camera, el, onTap, onHover, grab, zoomOnDouble }: Options) {
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const g = useRef<{ moved: boolean; x: number; y: number; d: number; k: number; tx: number; ty: number } | null>(null)
  const held = useRef<ReturnType<NonNullable<Options['grab']>>>(null)
  const speed = useRef({ x: 0, y: 0, t: 0 })
  const lastTap = useRef({ x: 0, y: 0, t: 0 })

  const local = (e: { clientX: number; clientY: number }) => {
    const r = el.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  useEffect(() => {
    const node = el.current!
    let mouseUntil = 0
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = local(e)
      if (e.ctrlKey || e.metaKey) return camera.zoomAt(p.x, p.y, Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.011))
      // a mouse wheel moves in whole notches; a trackpad reports three wheel units per pixel, often sideways too
      const notch = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0
      const mouse = e.deltaMode === 1 || (e.deltaX === 0 && notch !== 0 && Math.abs(notch) % 120 === 0 && Math.abs(notch + 3 * e.deltaY) > 1)
      if (mouse) mouseUntil = e.timeStamp + 300
      if (mouse || e.timeStamp < mouseUntil) camera.zoomAt(p.x, p.y, Math.exp(-Math.sign(e.deltaY) * Math.min(120, Math.abs(e.deltaY) * (e.deltaMode === 1 ? 33 : 1)) * 0.0021))
      else camera.panBy(-e.deltaX, -e.deltaY)
    }
    // Safari reports trackpad pinches its own way
    let scale = 1
    const gs = (e: Event) => {
      e.preventDefault()
      scale = 1
    }
    const gc = (e: Event) => {
      e.preventDefault()
      const s = e as SafariGesture
      if (fingers.current.size) return
      const p = local(s)
      camera.zoomAt(p.x, p.y, s.scale / scale)
      scale = s.scale
    }
    node.addEventListener('wheel', wheel, { passive: false })
    node.addEventListener('gesturestart', gs)
    node.addEventListener('gesturechange', gc)
    return () => {
      node.removeEventListener('wheel', wheel)
      node.removeEventListener('gesturestart', gs)
      node.removeEventListener('gesturechange', gc)
    }
  }, [camera, el])

  const begin = () => {
    const pts = [...fingers.current.values()]
    const c = camera.cam
    const two = pts.length > 1
    g.current = {
      moved: two || (g.current?.moved ?? false),
      x: two ? (pts[0].x + pts[1].x) / 2 : pts[0].x,
      y: two ? (pts[0].y + pts[1].y) / 2 : pts[0].y,
      d: two ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0,
      ...c,
    }
  }

  return {
    onPointerDown(e: PointerEvent) {
      if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return
      camera.stop()
      const p = local(e)
      fingers.current.set(e.pointerId, p)
      if (fingers.current.size > 2) return
      if (fingers.current.size === 1) {
        g.current = null
        held.current = e.button === 0 ? (grab?.(camera.toWorld(p.x, p.y)) ?? null) : null
      } else {
        held.current?.end()
        held.current = null
      }
      speed.current = { x: 0, y: 0, t: e.timeStamp }
      begin()
    },
    onPointerMove(e: PointerEvent) {
      const p = local(e)
      if (!fingers.current.has(e.pointerId)) {
        if (e.pointerType === 'mouse') onHover((e.target as Element).closest('[data-pin]') ? null : camera.toWorld(p.x, p.y), e)
        return
      }
      const before = fingers.current.get(e.pointerId)!
      fingers.current.set(e.pointerId, p)
      const s = g.current
      if (!s) return
      const pts = [...fingers.current.values()]
      if (pts.length === 1) {
        if (!s.moved && Math.hypot(p.x - s.x, p.y - s.y) < (e.pointerType === 'mouse' ? 4 : 8)) return
        if (!s.moved) {
          s.moved = true
          el.current!.setPointerCapture(e.pointerId)
        }
        if (held.current) return held.current.move(camera.toWorld(p.x, p.y))
        const dt = Math.max(1, e.timeStamp - speed.current.t)
        speed.current = { x: speed.current.x * 0.6 + ((p.x - before.x) / dt) * 0.4, y: speed.current.y * 0.6 + ((p.y - before.y) / dt) * 0.4, t: e.timeStamp }
        camera.claim(true)
        camera.set({ k: s.k, tx: s.tx + p.x - s.x, ty: s.ty + p.y - s.y })
      } else {
        const mx = (pts[0].x + pts[1].x) / 2
        const my = (pts[0].y + pts[1].y) / 2
        const k = Math.max(camera.kMin, Math.min(camera.kMax, (s.k * Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)) / (s.d || 1)))
        const f = k / s.k
        camera.claim(true)
        camera.set({ k, tx: mx - (s.x - s.tx) * f, ty: my - (s.y - s.ty) * f })
      }
    },
    onPointerUp(e: PointerEvent) {
      if (!fingers.current.delete(e.pointerId)) return
      const s = g.current
      if (fingers.current.size) {
        // one finger left after a pinch carries on as a pan from here
        begin()
        g.current!.moved = true
        return
      }
      g.current = null
      const drag = held.current
      held.current = null
      if (drag && s?.moved) return drag.end()
      if (!s) return
      if (s.moved) {
        const v = speed.current
        const fast = Math.hypot(v.x, v.y)
        if (e.pointerType !== 'mouse' && fast > 0.25 && e.timeStamp - v.t < 60 && s.d === 0) camera.glide({ ...camera.cam, tx: camera.cam.tx + v.x * 170, ty: camera.cam.ty + v.y * 170 }, 520)
        return
      }
      if (e.type === 'pointercancel' || (e.target as Element).closest('[data-pin]')) return
      const p = local(e)
      const t = lastTap.current
      if (zoomOnDouble && e.timeStamp - t.t < 320 && Math.hypot(p.x - t.x, p.y - t.y) < 24) {
        lastTap.current = { x: 0, y: 0, t: 0 }
        camera.zoomBy(e.shiftKey ? 1 / 1.9 : 1.9, p)
        return
      }
      lastTap.current = { ...p, t: e.timeStamp }
      onTap(camera.toWorld(p.x, p.y), e)
    },
  }
}
