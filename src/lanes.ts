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
/** Four-lane streets below this many vehicles a day usually work with three lanes. */
export const DIET_LIMIT = 20000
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
  const tagged = (v?: string) => v === 'lane' || v === 'street_side' || v === 'yes'
  const none = (v?: string) => v === 'no' || v === 'separate'
  const dirOf = (onRight: boolean): 'in' | 'out' => leg.flow ?? (onRight ? 'out' : 'in')

  // two-way with the centre line found in the photo: lay out each side of that line on its own
  const c = leg.centre
  if (!leg.flow && c != null && n % 2 === 0 && c > 8 && width - c > 8) {
    const m = n / 2
    const side = (w: number, dir: 'in' | 'out', bike: boolean, park?: string): Strip[] => {
      const b = bike ? 5 : 0
      const room = w - b - m * 10
      const p = none(park) || (leg.median && room < 7) ? 0 : room >= 7 ? Math.min(8, Math.floor(room * 2) / 2) : tagged(park) && w - b - m * 9 >= 7 ? 7 : 0
      const each = Math.round(((w - b - p) / m) * 10) / 10
      return [...(p ? [{ k: 'parking' as const, w: p }] : []), ...(b ? [{ k: 'bike' as const, w: b, d: dir }] : []), ...Array.from({ length: m }, () => ({ k: 'drive' as const, w: each, d: dir }))]
    }
    return [...side(c, 'in', isBike(cyc.left), park.left), ...side(width - c, 'out', isBike(cyc.right), park.right).reverse()]
  }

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

/**
 * A first proposal for one street: travel lanes no wider than they need to be, and the
 * width that frees up given to a bike lane (buffered where there is room) or a buffer.
 * Returns null when there is nothing worth changing.
 */
export function suggestStrips(leg: Leg, cur: Strip[], width: number): Strip[] | null {
  if (!cur.length) return null
  const busy = leg.cls === 'PART' || leg.cls === 'MART' || cur.some((x) => x.k === 'bus')
  const target = busy ? 11 : 10
  const s = cur.map((x) => ({ ...x }))
  let freed = width - total(cur)
  for (const x of s) {
    const cap = x.k === 'drive' || x.k === 'turn' ? target : x.k === 'parking' ? 8 : Infinity
    if (x.w > cap) {
      freed += x.w - cap
      x.w = cap
    }
  }
  // four lanes to three: a centre turn lane and one lane each way carries up to about 20,000 vehicles a day
  const drive = s.map((x, i) => (x.k === 'drive' ? i : -1)).filter((i) => i >= 0)
  if (!leg.flow && drive.length === 4 && !s.some((x) => x.k === 'turn') && leg.aadt && leg.aadt.n <= DIET_LIMIT) {
    freed += s[drive[2]].w
    s[drive[1]] = { k: 'turn', w: target, d: 'both' }
    s.splice(drive[2], 1)
  }
  if (freed < 1.5) return null
  const bike = s.findIndex((x) => x.k === 'bike')
  if (bike >= 0) {
    const grow = Math.min(freed, Math.max(0, 6 - s[bike].w))
    s[bike].w += grow
    freed -= grow
    const inner = bike < s.length / 2 ? bike + 1 : bike - 1
    if (freed >= 1.5 && s[inner] && s[inner].k !== 'buffer') {
      const w = Math.min(4, round(freed))
      s.splice(bike < s.length / 2 ? bike + 1 : bike, 0, { k: 'buffer', w })
      freed -= w
    }
  } else {
    // curb-side bike lanes, outside any parking, so parked cars shield them
    const sides: ('L' | 'R')[] = leg.flow ? [leg.flow === 'in' ? 'L' : 'R'] : freed >= 10 ? ['L', 'R'] : ['R']
    const per = freed / sides.length
    if (per >= 5) {
      for (const side of sides) {
        const w = per >= 8 ? 6 : 5
        const buf = per >= 7 ? Math.min(3, round(per - w)) : 0
        const d = side === 'L' ? (leg.flow ?? 'in') : (leg.flow ?? 'out')
        if (side === 'L') s.unshift({ k: 'bike', w, d }, ...(buf ? [{ k: 'buffer' as const, w: buf }] : []))
        else s.push(...(buf ? [{ k: 'buffer' as const, w: buf }] : []), { k: 'bike', w, d })
      }
    } else if (freed >= 2) {
      // not enough for a bike lane: a buffer between parked cars and moving traffic
      const p = s.findIndex((x) => x.k === 'parking')
      if (p >= 0) s.splice(p < s.length / 2 ? p + 1 : p, 0, { k: 'buffer', w: Math.min(3, round(freed)) })
    }
  }
  const out = fitDrive(s, width)
  return JSON.stringify(out) === JSON.stringify(cur) ? null : out
}
