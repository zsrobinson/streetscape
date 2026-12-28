import type { Item, Poly, Pt, Site } from '@/lib/types'
import { closestOnPath, pathD, round1 } from '@/lib/geom'
import { at, crossingAt, crossingReach, type Frame } from '../model/frame'
import { outline } from '../model/items'
import type { Camera } from './camera'

export const polyD = (p: Poly) => pathD(p.outer, true) + p.holes.map((h) => pathD(h, true)).join('')

/** Snap to the nearest curb or outline within reach, otherwise to a tenth of a foot. */
export function snapper(site: Site, items: Item[], camera: Camera, skip?: string) {
  const lines = [...site.curbs, ...items.filter((it) => it.id !== skip).map((it) => outline(site, it)?.edge).filter((e): e is Pt[] => !!e)]
  return (p: Pt, px = 12): Pt => {
    let best = { pt: p, d: px / camera.cam.k }
    for (const c of lines) {
      const q = closestOnPath(c, p)
      if (q.d < best.d) best = q
    }
    return [round1(best.pt[0]), round1(best.pt[1])]
  }
}

/** Where the lane handles sit: a little behind the stop bar, near enough to see with the crosswalk. */
export const workStation = (f: Frame) => {
  const s = crossingAt(f, (f.leg.lo + f.leg.hi) / 2) + crossingReach(f)
  return Math.min(s + 34, s + (f.end - s) * 0.6)
}

/** Lines the photo suggests, as short ticks to line lanes up with. */
export function paintTicks(f: Frame) {
  const s = workStation(f)
  return f.leg.paint.map((p) => pathD([at(f, s + 5, p.o), at(f, s + 12, p.o)])).join('')
}
