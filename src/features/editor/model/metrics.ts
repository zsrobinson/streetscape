import type { Design, Item, Leg, Pt, Site, Strip, View } from '../../../lib/types.ts'
import { crossingParts, dist, dot, lineCuts, polyArea, sub } from '../../../lib/geom.ts'
import { legView, limits } from '../../../lib/lanes.ts'
import { at, crossingAt, makeFrame, type Frame } from './frame.ts'
import { outline } from './items.ts'

/** Walking speed that signals are timed for, feet a second. */
export const WALK_SPEED = 3.5

export interface Crossing {
  /** stretches walked in the roadway, curb to refuge to curb */
  parts: number[]
  /** the longest of them: what someone has to manage in one go */
  longest: number
  total: number
  seconds: number
}

/** Offsets of the lines between strips, from the left curb to the right. */
export function edges(leg: Pick<Leg, 'lo'>, strips: Strip[]) {
  const out = [leg.lo]
  for (const s of strips) out.push(out[out.length - 1] + s.w)
  return out
}

/** Does this strip give people a protected place to stand partway across? */
export const isRefuge = (s: Strip) => (s.k === 'median' || !!s.isle) && s.w >= limits({ k: 'median' }).min - 0.05

/** Parts of the crossing that are not roadway: widened sidewalks and refuge islands. */
export function safeSpans(f: Frame, strips: Strip[]): [number, number][] {
  const e = edges(f.leg, strips)
  const length = dist(f.a, f.b)
  const across = (o: number) => dot(sub(at(f, crossingAt(f, o), o), f.a), f.u)
  return strips.flatMap((s, i): [number, number][] => {
    const first = i === 0
    const last = i === strips.length - 1
    if (s.k === 'walk' && (first || last)) return [[first ? -Infinity : across(e[i]), last ? Infinity : across(e[i + 1])]]
    if (isRefuge(s)) return [[Math.max(0, across(e[i])), Math.min(length, across(e[i + 1]))]]
    return []
  })
}

/** Where a crossing starts or ends on the sidewalk, because the street is narrower at the corner than further up. */
function beyondCurb(f: Frame, road: Site['road']): [number, number][] {
  const cuts = lineCuts(road.flatMap((r) => [r.outer, ...r.holes]), f.a, f.u)
  const length = dist(f.a, f.b)
  const inside = (x: number) => cuts.filter((c) => c <= x).length % 2 === 1
  // more than a bump-out's depth is a hole in the pavement data, not a sidewalk
  const far = Math.min(14, length / 2)
  const first = cuts.find((c) => c > 2 && c < far)
  const last = cuts.findLast((c) => c < length - 2 && c > length - far)
  return [
    ...(first !== undefined && !inside(0) && !inside(first - 0.1) ? [[0, first] as [number, number]] : []),
    ...(last !== undefined && !inside(length) && !inside(last + 0.1) ? [[last, length] as [number, number]] : []),
  ]
}

export function measure(f: Frame, strips: Strip[], polys: Pt[][], road: Site['road'] = []): Crossing {
  const parts = crossingParts(f.a, f.b, polys, [...safeSpans(f, strips), ...beyondCurb(f, road)])
  const longest = Math.max(0, ...parts)
  const total = parts.reduce((a, b) => a + b, 0)
  return { parts, longest, total, seconds: Math.round(longest / WALK_SPEED) }
}

export interface LegStats {
  now: Crossing
  next: Crossing
}
export interface Stats {
  legs: LegStats[]
  /** share by which the longest unprotected stretch shrinks, averaged over every street */
  shorter: number
  /** pavement given back by bump-outs and drawn areas, square feet */
  reclaimed: number
}

export const shown = (d: Design, view: View): Item[] => (view === 'proposed' ? d.items : d.items.filter((it) => it.built))
export const frames = (site: Site, d: Design, view: View): Frame[] => site.legs.map((leg) => makeFrame(leg, legView(leg, d, view).cross))

export function stats(site: Site, d: Design): Stats {
  const polys = (view: View) => shown(d, view).map((it) => outline(site, it)?.poly).filter((p): p is Pt[] => !!p)
  const was = polys('existing')
  const will = polys('proposed')
  const fNow = frames(site, d, 'existing')
  const fNext = frames(site, d, 'proposed')
  const legs = site.legs.map((leg, i) => ({
    now: measure(fNow[i], legView(leg, d, 'existing').strips, was, site.road),
    next: measure(fNext[i], legView(leg, d, 'proposed').strips, will, site.road),
  }))
  const counted = legs.filter((l) => l.now.longest > 1)
  const shorter = counted.length ? counted.reduce((n, l) => n + 1 - l.next.longest / l.now.longest, 0) / counted.length : 0
  const reclaimed = d.items.filter((it) => !it.built).reduce((n, it) => n + polyArea(outline(site, it)?.poly ?? []), 0)
  return { legs, shorter, reclaimed }
}

/** The proposal in one line. */
export function headline(s: Stats): string | null {
  const p = Math.round(s.shorter * 100)
  // a sliver off the crossings is not the news when a good piece of pavement is
  if (p > 0 && p < 5 && s.reclaimed >= 300) return `${(Math.round(s.reclaimed / 10) * 10).toLocaleString('en-US')} sq ft given back to people`
  if (p >= 1) return `Crossings ${p}% shorter on average`
  if (p <= -1) return `Crossings ${-p}% longer on average`
  return s.reclaimed >= 50 ? `${Math.round(s.reclaimed / 10) * 10} sq ft given back to people` : null
}

/** Has anything been proposed at all? */
export const hasPlan = (d: Design) => d.items.some((it) => !it.built) || Object.values(d.plan ?? {}).some((p) => p.strips || p.xw || p.cross)
