import type { Bump, Corner, Pt } from './types'

export const add = (p: Pt, q: Pt): Pt => [p[0] + q[0], p[1] + q[1]]
export const sub = (p: Pt, q: Pt): Pt => [p[0] - q[0], p[1] - q[1]]
export const mul = (p: Pt, s: number): Pt => [p[0] * s, p[1] * s]
export const dot = (p: Pt, q: Pt) => p[0] * q[0] + p[1] * q[1]
export const len = (p: Pt) => Math.hypot(p[0], p[1])
export const dist = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1])
export const unit = (p: Pt): Pt => {
  const n = len(p) || 1
  return [p[0] / n, p[1] / n]
}
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const round1 = (v: number) => Math.round(v * 10) / 10

export function pathD(pts: Pt[], close = false) {
  if (!pts.length) return ''
  return 'M' + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') + (close ? 'Z' : '')
}

export function polyArea(pts: Pt[]) {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}

export function centroid(pts: Pt[]): Pt {
  let x = 0
  let y = 0
  for (const p of pts) {
    x += p[0]
    y += p[1]
  }
  return [x / pts.length, y / pts.length]
}

/** Closest point on a polyline, with the index of the segment it falls on. */
export function closestOnPath(path: Pt[], p: Pt) {
  let best = { pt: path[0], seg: 0, d: Infinity }
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]
    const ab = sub(path[i + 1], a)
    const l2 = dot(ab, ab) || 1
    const t = clamp(dot(sub(p, a), ab) / l2, 0, 1)
    const q = add(a, mul(ab, t))
    const d = dist(p, q)
    if (d < best.d) best = { pt: q, seg: i, d }
  }
  return best
}

function intersect(p: Pt, d: Pt, q: Pt, e: Pt): Pt {
  const den = d[0] * e[1] - d[1] * e[0]
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den
  return add(p, mul(d, t))
}

/** Unit normals pointing from each curb line into its own roadway. */
export function cornerNormals(c: Corner) {
  const a = c.a!
  const b = c.b!
  const nA = unit(mul(sub(b, mul(a, dot(a, b))), -1))
  const nB = unit(mul(sub(a, mul(b, dot(a, b))), -1))
  return { nA, nB }
}

export interface BumpLimits {
  dMax: number
  lMinA: number
  lMinB: number
  lMaxA: number
  lMaxB: number
  rMax: number
}

export interface BumpShape {
  /** the new curb line, end to end */
  curb: Pt[]
  /** closed outline of the reclaimed pavement */
  poly: Pt[]
  posts: Pt[]
  handles: { dA: Pt; dB: Pt; lA: Pt; lB: Pt }
  nA: Pt
  nB: Pt
  pi2: Pt
  limits: BumpLimits
  /** the parameters after clamping to what fits */
  fit: Pick<Bump, 'dA' | 'dB' | 'lA' | 'lB' | 'r'>
}

/** Deepest a bump-out may go. Normally it takes the parking lane (7 to 8 ft); painted ones are sometimes deeper. */
export const MAX_DEPTH = 14
export const DEFAULT_BUMP = { dA: 7, dB: 7, lA: 24, lB: 24, r: 10 }

/**
 * Build a corner bump-out. Both curb lines are pushed out into their roadways,
 * joined with a new corner radius, and tapered back to the existing curb at 45 degrees.
 */
export function buildBump(c: Corner, b: Pick<Bump, 'dA' | 'dB' | 'lA' | 'lB' | 'r'>): BumpShape {
  const pi = c.pi!
  const a = c.a!
  const bb = c.b!
  const path = c.path!
  const { nA, nB } = cornerNormals(c)
  const theta = Math.acos(clamp(dot(a, bb), -1, 1))

  const dA = clamp(b.dA, 0, MAX_DEPTH)
  const dB = clamp(b.dB, 0, MAX_DEPTH)
  const pi2 = intersect(add(pi, mul(nA, dA)), a, add(pi, mul(nB, dB)), bb)
  // stations are measured from the existing corner point along each curb
  const offA = dot(sub(pi2, pi), a)
  const offB = dot(sub(pi2, pi), bb)

  const lMaxA = dot(sub(path[0], pi), a) - dA - 1
  const lMaxB = dot(sub(path[path.length - 1], pi), bb) - dB - 1
  const lMinA = Math.max(6, offA + 5)
  const lMinB = Math.max(6, offB + 5)
  const lA = clamp(b.lA, lMinA, Math.max(lMinA, lMaxA))
  const lB = clamp(b.lB, lMinB, Math.max(lMinB, lMaxB))

  const tan = Math.tan(theta / 2)
  const rMax = Math.max(2, Math.min(25, (Math.min(lA - offA, lB - offB) - 2) * tan))
  const r = clamp(b.r, 2, rMax)
  const T = r / tan
  const tA = add(pi2, mul(a, T))
  const tB = add(pi2, mul(bb, T))
  const centre = add(pi2, mul(unit(add(a, bb)), r / Math.sin(theta / 2)))

  const arc: Pt[] = []
  const a0 = Math.atan2(tA[1] - centre[1], tA[0] - centre[0])
  let sweep = Math.atan2(tB[1] - centre[1], tB[0] - centre[0]) - a0
  while (sweep > Math.PI) sweep -= 2 * Math.PI
  while (sweep < -Math.PI) sweep += 2 * Math.PI
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / 0.1))
  for (let i = 0; i <= steps; i++) {
    const t = a0 + (sweep * i) / steps
    arc.push([centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t)])
  }

  const eA = add(pi2, mul(a, lA - offA))
  const eB = add(pi2, mul(bb, lB - offB))
  const fA = closestOnPath(path, add(sub(eA, mul(nA, dA)), mul(a, dA)))
  const fB = closestOnPath(path, add(sub(eB, mul(nB, dB)), mul(bb, dB)))

  const curb: Pt[] = [fA.pt, eA, ...arc, eB, fB.pt]
  const back = path.slice(fA.seg + 1, fB.seg + 1).reverse()
  const poly = [...curb, ...back]

  // flexible posts every 6 ft along the full-depth edge
  const posts: Pt[] = []
  const edge = [eA, ...arc, eB]
  let carry = 0
  for (let i = 0; i < edge.length - 1; i++) {
    const seg = sub(edge[i + 1], edge[i])
    const L = len(seg)
    let s = carry
    while (s <= L) {
      posts.push(add(edge[i], mul(seg, s / (L || 1))))
      s += 6
    }
    carry = s - L
  }
  if (dA > 0.5) posts.push(add(fA.pt, mul(sub(eA, fA.pt), 0.5)))
  if (dB > 0.5) posts.push(add(fB.pt, mul(sub(eB, fB.pt), 0.5)))

  return {
    curb,
    poly,
    posts,
    nA,
    nB,
    pi2,
    handles: {
      dA: add(tA, mul(sub(eA, tA), 0.5)),
      dB: add(tB, mul(sub(eB, tB), 0.5)),
      lA: eA,
      lB: eB,
    },
    limits: { dMax: MAX_DEPTH, lMinA, lMinB, lMaxA, lMaxB, rMax },
    fit: { dA, dB, lA, lB, r },
  }
}

/** Middle of the existing corner, nudged into the road: where the add button sits. */
export function cornerAnchor(c: Corner): Pt {
  const path = c.path!
  const mid = closestOnPath(path, c.pi!).pt
  const out = unit(sub(c.pi!, mid))
  return add(mid, mul(out, 5))
}

/** Where a line (point c, unit direction n) crosses a set of closed rings, as sorted distances along n. */
function lineCuts(rings: Pt[][], c: Pt, n: Pt): number[] {
  const out: number[] = []
  const m: Pt = [-n[1], n[0]]
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const p = sub(ring[i], c)
      const q = sub(ring[(i + 1) % ring.length], c)
      const dp = dot(p, m)
      const dq = dot(q, m)
      if (dp > 0 !== dq > 0) {
        const t = dp / (dp - dq)
        out.push(dot(p, n) + (dot(q, n) - dot(p, n)) * t)
      }
    }
  }
  return out.sort((x, y) => x - y)
}

export interface CrossLine {
  /** where people cross: from the left curb to the right curb, looking away from the intersection */
  a: Pt
  b: Pt
  /** where the lanes begin, on the centreline just past the crossing */
  c: Pt
  /** unit vector square to the street, pointing to the right-hand curb */
  n: Pt
  /** the two curbs measured square to the street from c */
  lo: number
  hi: number
}

type Roadish = { road: { outer: Pt[]; holes: Pt[][] }[]; corners: Corner[] }
type Legish = { id: number; exit: Pt; dir: Pt; width?: number; cross?: [Pt, Pt] | null }

/** The stretch of road a line (through c along n) lies in, nearest to c. */
function span(rings: Pt[][], c: Pt, n: Pt, slack = 2): [number, number] | null {
  const cuts = lineCuts(rings, c, n)
  let best: [number, number] | null = null
  let gap = Infinity
  for (let i = 0; i + 1 < cuts.length; i += 2) {
    const g = cuts[i] <= slack && cuts[i + 1] >= -slack ? 0 : Math.min(Math.abs(cuts[i]), Math.abs(cuts[i + 1]))
    if (g < gap) {
      gap = g
      best = [cuts[i], cuts[i + 1]]
    }
  }
  return best && gap < 25 ? best : null
}

/**
 * Where a leg is crossed and where its lanes begin. People cross from corner to corner,
 * so the crossing runs between the two corners that flank the leg, just outside their
 * curves, even when that makes it skewed. A leg with one usable corner is crossed square
 * to the street from that corner; a leg with none, just outside the intersection.
 */
export function crossLine(site: Roadish, leg: Legish): CrossLine | null {
  const dir = unit(leg.dir)
  const n: Pt = [-dir[1], dir[0]]
  const rings = site.road.flatMap((p) => [p.outer, ...p.holes])
  let left: Pt | null = null
  let right: Pt | null = null
  if (leg.cross) [left, right] = leg.cross
  else {
    for (const c of site.corners) {
      if (!c.ok) continue
      const along = c.legA === leg.id ? c.a! : c.legB === leg.id ? c.b! : null
      if (!along) continue
      const station = (c.radius ?? 8) / Math.tan(((c.angle ?? 90) * Math.PI) / 360) + 4
      const m = add(c.pi!, mul(along, station))
      if (dot(sub(m, leg.exit), n) < 0) left = m
      else right = m
    }
    let tries: Pt[] = []
    if (left && right) {
      const u = unit(sub(right, left))
      const inRoad = span(rings, left, u)
      // corner to corner only when that is a believable crosswalk: not wildly skewed, and on pavement all the way
      const bad = Math.abs(dot(u, n)) < 0.8 || dist(left, right) > 110 || !inRoad || inRoad[1] < dist(left, right) - 3
      if (bad) {
        // fall back to crossing square to the street, from the corner nearer the middle first
        tries = dot(sub(left, leg.exit), dir) < dot(sub(right, leg.exit), dir) ? [left, right] : [right, left]
        left = right = null
      }
    } else tries = [left ?? right ?? add(leg.exit, mul(dir, 4))]
    if (!left || !right) {
      // at a flared or skewed mouth a square line can miss the far curb and run on across the
      // next street, so look a little further out, and at the other corner, and keep a sane width
      let pick: { at: Pt; sp: [number, number] } | null = null
      const wide = (leg.width ?? Infinity) * 1.4
      for (const from of tries) {
        for (const step of [0, 8, 16]) {
          const at = add(from, mul(dir, step))
          const sp = span(rings, at, n)
          if (sp && (!pick || sp[1] - sp[0] < pick.sp[1] - pick.sp[0] - 3)) pick = { at, sp }
        }
        if (pick && pick.sp[1] - pick.sp[0] <= wide) break
      }
      if (!pick) return null
      left = add(pick.at, mul(n, pick.sp[0]))
      right = add(pick.at, mul(n, pick.sp[1]))
    }
  }
  const t = Math.max(dot(sub(left, leg.exit), dir), dot(sub(right, leg.exit), dir)) + 12
  const c = add(leg.exit, mul(dir, t))
  // the lanes are laid out for the street's usual width, taken a little way up the block
  const sp = span(rings, add(c, mul(dir, 30)), n) ?? span(rings, c, n)
  const lo = sp ? sp[0] : dot(sub(left, c), n)
  const hi = sp ? sp[1] : dot(sub(right, c), n)
  return { a: left, b: right, c, n, lo, hi }
}

/** Walking distance across the leg that is still roadway once the given reclaimed outlines are taken out. */
export function crossingWidth(line: CrossLine, polys: Pt[][]) {
  const len = dist(line.a, line.b)
  const u = unit(sub(line.b, line.a))
  const spans: [number, number][] = []
  for (const poly of polys) {
    const cuts = lineCuts([poly], line.a, u)
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const a = Math.max(cuts[i], 0)
      const b = Math.min(cuts[i + 1], len)
      if (b > a) spans.push([a, b])
    }
  }
  spans.sort((x, y) => x[0] - y[0])
  let covered = 0
  let end = -Infinity
  for (const [a, b] of spans) {
    if (b <= end) continue
    covered += b - Math.max(a, end)
    end = b
  }
  return Math.max(0, len - covered)
}

/** Drop points that change the shape by less than tol (Douglas-Peucker). Keeps both ends. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  let worst = 0
  let at = 0
  const a = pts[0]
  const b = pts[pts.length - 1]
  const ab = sub(b, a)
  const L = len(ab) || 1
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i][0] - a[0]) * ab[1] - (pts[i][1] - a[1]) * ab[0]) / L
    if (d > worst) {
      worst = d
      at = i
    }
  }
  if (worst <= tol) return [a, b]
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)]
}

/**
 * When a and b both sit on the same curb, the curb's own points between them, so an
 * outline drawn by tapping two spots on a curb follows it instead of cutting the corner.
 */
export function curbBetween(curbs: Pt[][], a: Pt, b: Pt): Pt[] | null {
  for (const c of curbs) {
    const pa = closestOnPath(c, a)
    const pb = closestOnPath(c, b)
    if (pa.d > 0.6 || pb.d > 0.6) continue
    const key = (q: { seg: number; pt: Pt }) => q.seg + Math.min(0.999, dist(c[q.seg], q.pt) / (dist(c[q.seg], c[q.seg + 1]) || 1))
    const closed = dist(c[0], c[c.length - 1]) < 0.5
    const forward = (i: typeof pa, j: typeof pa): Pt[] | null =>
      key(i) <= key(j) ? c.slice(i.seg + 1, j.seg + 1) : closed ? [...c.slice(i.seg + 1, c.length - 1), ...c.slice(0, j.seg + 1)] : null
    const length = (pts: Pt[]) => [a, ...pts, b].reduce((n, p, i, all) => (i ? n + dist(all[i - 1], p) : 0), 0)
    const ways = [forward(pa, pb), forward(pb, pa)?.slice().reverse() ?? null].filter((w): w is Pt[] => !!w && w.length > 0)
    if (!ways.length) return null
    const best = ways.sort((x, y) => length(x) - length(y))[0]
    if (length(best) > 260) return null
    return simplify([a, ...best, b], 0.25)
      .slice(1, -1)
      .map((p) => [round1(p[0]), round1(p[1])] as Pt)
  }
  return null
}
