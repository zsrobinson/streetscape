import type { Pt } from '@/lib/types'
import { at, crossingAt, crossingReach, type Frame } from '../model/frame'
import type { Camera, Cam } from './camera'

/** Frame the whole intersection: every crossing, and enough of each street to read its lanes. */
export function fitCam(camera: Camera, fs: Frame[]): Cam {
  const { pad, size } = camera
  const w = size.w - pad.l - pad.r
  const h = size.h - pad.t - pad.b
  const pts = fs.flatMap((f) => [f.a, f.b])
  if (!pts.length) return camera.frame(-120, -120, 120, 120)
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const more = Math.min(w, h) < 520 ? 34 : 62
  // a square view, so streets read equally well in every direction
  const r = Math.min(150, Math.max(x1 - x0, y1 - y0) / 2 + more)
  return camera.frame(cx - r, cy - r, cx + r, cy + r)
}

/** Close enough on one street to work on its lanes, without moving when it is already comfortable. */
export function focusCam(camera: Camera, f: Frame, part: 'lanes' | 'walk'): Cam | null {
  const { pad, size, cam } = camera
  const w = size.w - pad.l - pad.r
  const h = size.h - pad.t - pad.b
  const width = f.leg.hi - f.leg.lo
  const mid = (f.leg.lo + f.leg.hi) / 2
  const c = crossingAt(f, mid)
  const spot = at(f, c + (part === 'walk' ? 0 : crossingReach(f) + 18), mid)
  const need = Math.min(11, (Math.min(w, h) * (Math.min(w, h) < 520 ? 0.62 : 0.36)) / width)
  const [sx, sy] = camera.toScreen(spot)
  const inset = 90
  const inView = sx > pad.l + inset && sx < size.w - pad.r - inset && sy > pad.t + inset && sy < size.h - pad.b - inset
  if (inView && cam.k >= need * 0.75) return null
  const k = Math.max(cam.k, need)
  return { k, tx: pad.l + w / 2 - spot[0] * k, ty: pad.t + h / 2 - spot[1] * k }
}

export const angleOf = (v: Pt) => (Math.atan2(v[1], v[0]) * 180) / Math.PI
