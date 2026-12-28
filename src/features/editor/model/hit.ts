import type { Item, Pt, Site, Strip } from '../../../lib/types.ts'
import { inside } from '../../../lib/geom.ts'
import { crossingAt, crossingReach, locate, type Frame } from './frame.ts'
import { edges } from './metrics.ts'
import { outline } from './items.ts'

export type Sel = { t: 'item'; id: string } | { t: 'leg'; id: number; strip: number | null } | { t: 'walk'; id: number }
export const sameSel = (a: Sel | null, b: Sel | null) =>
  a === b || (!!a && !!b && a.t === b.t && a.id === b.id && (a.t !== 'leg' || (b.t === 'leg' && a.strip === b.strip)))

/** What is under a point on the ground: a bump-out or area, else a crosswalk, else a lane. */
export function hit(site: Site, items: Item[], fs: Frame[], strips: Strip[][], p: Pt): Sel | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const o = outline(site, items[i])
    if (o && inside(o.poly, p)) return { t: 'item', id: items[i].id }
  }
  let best: { sel: Sel; off: number } | null = null
  for (const f of fs) {
    const { s, o } = locate(f, p)
    const { lo, hi } = f.leg
    const off = Math.max(lo - o, o - hi, 0)
    if (off > 6 || s > f.end + 10) continue
    const c = crossingAt(f, Math.max(lo, Math.min(hi, o)))
    const reach = crossingReach(f)
    if (s < c - reach - 2) continue
    const score = off + Math.max(0, s) * 0.002
    if (best && best.off <= score) continue
    if (s < c + reach + 1) best = { sel: { t: 'walk', id: f.leg.id }, off: score }
    else {
      const e = edges(f.leg, strips[f.leg.id])
      let i = e.findIndex((x, j) => j > 0 && o < x) - 1
      if (i < 0) i = o <= lo ? 0 : strips[f.leg.id].length - 1
      best = { sel: { t: 'leg', id: f.leg.id, strip: i }, off: score }
    }
  }
  return best?.sel ?? null
}
