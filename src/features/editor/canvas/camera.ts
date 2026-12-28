import { useSyncExternalStore } from 'react'
import type { Pt } from '@/lib/types'

/** Screen pixels = feet * k + (tx, ty). */
export interface Cam {
  k: number
  tx: number
  ty: number
}
export interface Pad {
  t: number
  r: number
  b: number
  l: number
}

/**
 * The view onto the street. It lives outside React: panning moves a few transforms directly, and
 * components only render again when something they asked about changes (see useCamera).
 */
export class Camera {
  cam: Cam = { k: 1.6, tx: 0, ty: 0 }
  size = { w: 0, h: 0 }
  pad: Pad = { t: 0, r: 0, b: 0, l: 0 }
  kMin = 0.4
  kMax = 40
  /** moved by hand, so a resize should not snap back to the fitted view */
  touched = false
  private subs = new Set<() => void>()
  private rest = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private raf = 0

  /** Every frame the view changes. */
  onMove = (f: () => void) => {
    this.subs.add(f)
    return () => void this.subs.delete(f)
  }
  /** Shortly after it stops changing. */
  onRest = (f: () => void) => {
    this.rest.add(f)
    return () => void this.rest.delete(f)
  }

  set(cam: Cam) {
    this.cam = cam
    for (const f of this.subs) f()
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      for (const f of this.rest) f()
    }, 90)
  }

  /** Say whether the view is one the person chose. */
  claim(byHand: boolean) {
    this.touched = byHand
  }
  resize(size: { w: number; h: number }, pad: Pad, kMin: number) {
    this.size = size
    this.pad = pad
    this.kMin = kMin
  }

  stop() {
    cancelAnimationFrame(this.raf)
  }

  glide(to: Cam, ms = 260) {
    this.stop()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || ms <= 0) return this.set(to)
    const from = this.cam
    const t0 = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms)
      const e = 1 - (1 - t) ** 3
      // zoom evenly to the eye, and keep the point that is fixed in both views fixed on the way
      const k = from.k * (to.k / from.k) ** e
      const f = Math.abs(to.k - from.k) < 1e-6 ? e : (k - from.k) / (to.k - from.k)
      this.set({ k, tx: from.tx + (to.tx - from.tx) * f, ty: from.ty + (to.ty - from.ty) * f })
      if (t < 1) this.raf = requestAnimationFrame(step)
    }
    this.raf = requestAnimationFrame(step)
  }

  private around(sx: number, sy: number, factor: number): Cam {
    const c = this.cam
    const k = Math.max(this.kMin, Math.min(this.kMax, c.k * factor))
    const f = k / c.k
    return { k, tx: sx - (sx - c.tx) * f, ty: sy - (sy - c.ty) * f }
  }
  zoomAt(sx: number, sy: number, factor: number) {
    this.stop()
    this.touched = true
    this.set(this.around(sx, sy, factor))
  }
  /** One step in or out, about the middle of the open part of the canvas or a given spot. */
  zoomBy(factor: number, at?: { x: number; y: number }) {
    const { pad, size } = this
    this.touched = true
    this.glide(this.around(at?.x ?? (pad.l + size.w - pad.r) / 2, at?.y ?? (pad.t + size.h - pad.b) / 2, factor), 200)
  }
  panBy(dx: number, dy: number) {
    this.stop()
    this.touched = true
    this.set({ ...this.cam, tx: this.cam.tx + dx, ty: this.cam.ty + dy })
  }

  /** The view that frames a box of ground in the open part of the canvas. */
  frame(x0: number, y0: number, x1: number, y1: number): Cam {
    const { pad, size } = this
    const w = Math.max(40, size.w - pad.l - pad.r)
    const h = Math.max(40, size.h - pad.t - pad.b)
    const k = Math.max(this.kMin, Math.min(this.kMax, Math.min(w / (x1 - x0), h / (y1 - y0))))
    return { k, tx: pad.l + w / 2 - ((x0 + x1) / 2) * k, ty: pad.t + h / 2 - ((y0 + y1) / 2) * k }
  }

  toWorld = (x: number, y: number): Pt => [(x - this.cam.tx) / this.cam.k, (y - this.cam.ty) / this.cam.k]
  toScreen = (p: Pt): Pt => [p[0] * this.cam.k + this.cam.tx, p[1] * this.cam.k + this.cam.ty]
}

/** Something about the camera, rounded by the caller so it changes rarely. */
export function useCamera<T extends string | number | boolean>(camera: Camera, pick: (c: Camera) => T): T {
  return useSyncExternalStore(camera.onMove, () => pick(camera))
}
