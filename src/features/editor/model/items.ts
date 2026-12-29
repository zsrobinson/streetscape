import type { Area, Bump, Item, Pt, Site, Strip } from '../../../lib/types.ts'
import { add, buildBump, closestOnPath, dist, mul, sub } from '../../../lib/geom.ts'
import { locate, type Frame } from './frame.ts'
import { limits } from '../../../lib/lanes.ts'

export interface Outline {
  poly: Pt[]
  /** the new curb line, end to end */
  edge: Pt[]
  posts: Pt[]
}

/** Posts every 6 ft along an outline, skipping stretches that run along an existing curb. */
function outlinePosts(pts: Pt[], curbs: Pt[][]) {
  const out: Pt[] = []
  let carry = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const L = dist(a, b)
    let s = carry
    while (s <= L) {
      const p = add(a, mul(sub(b, a), s / (L || 1)))
      if (!curbs.some((c) => closestOnPath(c, p).d < 1.5)) out.push(p)
      s += 6
    }
    carry = s - L
  }
  return out
}

export function outline(site: Pick<Site, 'corners' | 'curbs'>, it: Item): Outline | null {
  if (it.kind === 'bump') {
    const c = site.corners[it.corner]
    if (!c?.ok) return null
    const s = buildBump(c, it)
    // where it reaches out by nothing it is just the old curb, which needs no new edge
    const off = (p: Pt) => !site.curbs.some((x) => closestOnPath(x, p).d < 0.7)
    const away = s.curb.map(off)
    const from = Math.max(0, away.indexOf(true) - 1)
    const to = away.lastIndexOf(true) + 2
    return { poly: s.poly, edge: to > 1 ? s.curb.slice(from, to) : s.curb, posts: s.posts.filter(off) }
  }
  if (it.pts.length < 3) return null
  return { poly: it.pts, edge: [...it.pts, it.pts[0]], posts: outlinePosts(it.pts, site.curbs) }
}

/** Which curb of leg `legId` a corner sits on, looking away from the intersection. */
export function cornerSide(site: Pick<Site, 'corners'>, corner: number, f: Frame): 'left' | 'right' {
  const c = site.corners[corner]
  const along = c.legA === f.leg.id ? c.a! : c.b!
  const p = add(c.pi!, mul(along, 30))
  const o = locate(f, p).o
  return Math.abs(o - f.leg.lo) < Math.abs(o - f.leg.hi) ? 'left' : 'right'
}

/** Room beside a curb before the first lane that has to stay clear, and what that lane is. */
export function roomAtCurb(strips: Strip[], side: 'left' | 'right'): { room: number; next: Strip | null } {
  const s = side === 'left' ? strips : [...strips].reverse()
  let room = 0
  for (const x of s) {
    // painted-off space along the curb is room too; a buffer further out belongs to the bike lane
    if (x.k !== 'parking' && x.k !== 'walk' && !(x.k === 'buffer' && x === s[0])) return { room, next: x }
    room += x.w
  }
  return { room, next: null }
}

/** A bump-out takes the parking or painted-off space beside it, and nothing where there is none. */
export function bumpDepth(strips: Strip[], side: 'left' | 'right') {
  const { room } = roomAtCurb(strips, side)
  return Math.min(9, Math.floor(room * 2) / 2)
}

const LANE = { drive: 'travel lane', turn: 'turn lane', bus: 'bus lane', bike: 'bike lane', buffer: 'buffer', median: 'median', parking: 'parking', walk: 'sidewalk', rail: 'light rail tracks' } as const

/** What a bump-out would get in the way of on one of its two streets. */
export function bumpClash(strips: Strip[], side: 'left' | 'right', depth: number): { over: number; text: string } | null {
  const { room, next } = roomAtCurb(strips, side)
  const over = Math.round((depth - room) * 10) / 10
  if (over <= 0.4 || !next) return null
  if (next.k === 'bike' || next.k === 'buffer') return { over, text: 'It blocks the bike lane by the curb.' }
  const left = next.w - over
  if ((next.k === 'drive' || next.k === 'turn' || next.k === 'bus') && left >= limits(next).min) return null
  return { over, text: `It reaches ${over} ft into the ${LANE[next.k]}.` }
}

/** The shorter, tighter default every new bump-out starts from. */
export function newBump(corner: number, depths: { dA: number; dB: number }, over: Partial<Bump> = {}): Bump {
  const none = depths.dA + depths.dB === 0
  return { kind: 'bump', id: '', corner, ...depths, lA: 24, lB: 24, r: none ? 5 : 10, finish: 'paint', color: 0, built: false, ...over }
}

export const isArea = (it: Item): it is Area => it.kind === 'area'
export const isBump = (it: Item): it is Bump => it.kind === 'bump'
