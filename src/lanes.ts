import type { Crosswalk, Design, Leg, LegState, Pt, Strip, StripKind, View } from './types'
import { add, mul, sub, unit, dot, type CrossLine } from './geom'

export const KINDS: { id: StripKind; label: string; short: string; min: number; ideal: number; max: number; hint: string }[] = [
  { id: 'drive', label: 'Travel', short: '', min: 9, ideal: 10, max: 11, hint: '10 ft suits most city streets; 11 ft where buses or trucks run. Wider lanes invite speeding.' },
  { id: 'turn', label: 'Turn', short: 'Turn', min: 9, ideal: 10, max: 11, hint: '10 ft is enough for a turn lane.' },
  { id: 'parking', label: 'Parking', short: 'P', min: 7, ideal: 8, max: 9, hint: '7 to 8 ft. Bump-outs take their space from here.' },
  { id: 'bike', label: 'Bike', short: 'Bike', min: 5, ideal: 6, max: 8, hint: '5 ft at the least, 6 ft or more preferred, with a buffer beside moving or parked cars.' },
  { id: 'bus', label: 'Bus', short: 'Bus', min: 10, ideal: 11, max: 12, hint: '11 to 12 ft.' },
  { id: 'buffer', label: 'Buffer', short: '', min: 2, ideal: 3, max: 6, hint: '2 to 3 ft of painted or posted space protects a bike lane.' },
  { id: 'median', label: 'Median', short: '', min: 6, ideal: 8, max: 20, hint: '6 ft or more gives people a safe place to wait partway across.' },
]
export const kind = (k: StripKind) => KINDS.find((x) => x.id === k)!
export const hasDir = (k: StripKind) => k === 'drive' || k === 'turn' || k === 'bike' || k === 'bus'
export const total = (s: Strip[]) => s.reduce((n, x) => n + x.w, 0)
const round = (v: number) => Math.round(v * 2) / 2

/** Spread whatever width is left over (or missing) across the travel lanes so the layout spans curb to curb. */
export function fitDrive(strips: Strip[], width: number): Strip[] {
  const drive = strips.filter((s) => s.k === 'drive' || s.k === 'turn')
  if (!drive.length) return strips
  const each = (width - (total(strips) - total(drive))) / drive.length
  if (each < 7) return strips
  let left = width - (total(strips) - total(drive))
  return strips.map((s) => {
    if (s.k !== 'drive' && s.k !== 'turn') return s
    const i = drive.indexOf(s)
    const w = i === drive.length - 1 ? Math.round(left * 10) / 10 : round(each)
    left -= w
    return { ...s, w }
  })
}

/**
 * A first guess at a leg's lanes from OpenStreetMap tags and rules of thumb.
 * It is a starting point for people to correct, not a survey.
 */
export function guessStrips(leg: Leg, width: number): Strip[] {
  if (leg.strips) return fitDrive(leg.strips, width)
  const o = leg.osm ?? {}
  if (o.highway === 'pedestrian') return []
  const flip = o.along === 'in' // OSM "right" is our left when the way is drawn toward the intersection
  const side = (key: string): { left?: string; right?: string } => {
    const both = o[`${key}:both`] ?? o[key]
    const l = o[`${key}:left`] ?? both
    const r = o[`${key}:right`] ?? both
    return flip ? { left: r, right: l } : { left: l, right: r }
  }
  let n = parseInt(o.lanes ?? '', 10)
  if (!n) n = leg.flow ? (width >= 30 ? 2 : 1) : width >= 56 ? 4 : 2
  const cyc = side('cycleway')
  const park = side('parking')
  const isBike = (v?: string) => v === 'lane' || v === 'track'
  const isBus = (v?: string) => v === 'share_busway'
  const dirOf = (onRight: boolean): 'in' | 'out' => leg.flow ?? (onRight ? 'out' : 'in')

  const lanes: Strip[] = []
  if (leg.flow) for (let i = 0; i < n; i++) lanes.push({ k: 'drive', w: 10, d: leg.flow })
  else {
    const fwd = parseInt((flip ? o['lanes:backward'] : o['lanes:forward']) ?? '', 10) || Math.floor(n / 2)
    const back = parseInt((flip ? o['lanes:forward'] : o['lanes:backward']) ?? '', 10) || Math.floor(n / 2)
    for (let i = 0; i < back; i++) lanes.push({ k: 'drive', w: 10, d: 'in' })
    if (fwd + back < n) lanes.push({ k: 'turn', w: 10, d: 'both' })
    for (let i = 0; i < fwd; i++) lanes.push({ k: 'drive', w: 10, d: 'out' })
  }
  if (isBus(cyc.left) && lanes.length > 1) lanes[0] = { k: 'bus', w: 11, d: lanes[0].d }
  if (isBus(cyc.right) && lanes.length > 1) lanes[lanes.length - 1] = { k: 'bus', w: 11, d: lanes[lanes.length - 1].d }

  const left: Strip[] = []
  const right: Strip[] = []
  if (isBike(cyc.left)) left.push({ k: 'bike', w: 5, d: dirOf(false) })
  if (isBike(cyc.right)) right.unshift({ k: 'bike', w: 5, d: dirOf(true) })
  const used = () => total(lanes) + total(left) + total(right)
  const tagged = (v?: string) => v === 'lane' || v === 'street_side' || v === 'yes'
  const none = (v?: string) => v === 'no' || v === 'separate'
  // parking where OSM says so, otherwise wherever there is clearly room for it
  if (leg.median !== 'right' && (tagged(park.right) || (!none(park.right) && width - used() >= 7.5))) right.push({ k: 'parking', w: 8 })
  if (leg.median !== 'left' && (tagged(park.left) || (!none(park.left) && width - used() >= 7.5))) left.unshift({ k: 'parking', w: 8 })
  let strips = [...left, ...lanes, ...right]
  // too tight: narrow parking to 7, then drop it one side at a time
  const lanesMin = (s: Strip[]) => s.filter((x) => x.k === 'drive' || x.k === 'turn').length * 9 + total(s.filter((x) => x.k !== 'drive' && x.k !== 'turn'))
  if (lanesMin(strips) > width) strips = strips.map((s) => (s.k === 'parking' ? { ...s, w: 7 } : s))
  while (lanesMin(strips) > width && strips.some((s) => s.k === 'parking')) {
    const i = strips.findIndex((s) => s.k === 'parking')
    strips = strips.filter((_, j) => j !== i)
  }
  return fitDrive(strips, width)
}

export interface LegView {
  strips: Strip[]
  xw: Crosswalk
  edited: boolean
}

/** What a leg looks like in the given view, after the person's corrections and proposal are applied. */
export function legView(leg: Leg, width: number, design: Design, view: View): LegView {
  const today: LegState = design.today?.[leg.id] ?? {}
  const plan: LegState = (view === 'proposed' && design.plan?.[leg.id]) || {}
  return {
    strips: plan.strips ?? today.strips ?? guessStrips(leg, width),
    xw: plan.xw ?? today.xw ?? leg.xw ?? 'none',
    edited: view === 'proposed' ? !!design.plan?.[leg.id] : !!design.today?.[leg.id],
  }
}

/** The leg's centreline from the crossing outward, as points to build lane bands along. */
export function legPath(leg: Leg, line: CrossLine): Pt[] {
  const dir = unit(leg.dir)
  const t = dot(sub(line.c, leg.exit), dir)
  const pts: Pt[] = [line.c]
  for (const p of leg.line) if (dot(sub(p, leg.exit), dir) > t + 4) pts.push(p)
  if (pts.length < 2) pts.push(add(line.c, mul(dir, Math.max(20, leg.run - t))))
  return pts
}

/** Shift a polyline sideways (positive = right of travel when heading along it). */
export function offsetPath(pts: Pt[], off: number): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < pts.length; i++) {
    const a = unit(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]))
    const prev = i > 0 ? unit(sub(pts[i], pts[i - 1])) : a
    const cos = Math.max(0.5, dot(a, prev))
    out.push(add(pts[i], mul([-a[1], a[0]], off / cos)))
  }
  return out
}

/** Point and heading a given distance along a polyline. */
export function along(pts: Pt[], s: number): { p: Pt; d: Pt } {
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = sub(pts[i + 1], pts[i])
    const L = Math.hypot(seg[0], seg[1])
    if (s <= L || i === pts.length - 2) return { p: add(pts[i], mul(seg, Math.min(1, s / (L || 1)))), d: unit(seg) }
    s -= L
  }
  return { p: pts[0], d: [1, 0] }
}
