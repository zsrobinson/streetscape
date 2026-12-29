import type { Leg, Pt } from '../../../lib/types.ts'
import { add, dist, dot, mul, sub, unit } from '../../../lib/geom.ts'

/** Depth of a crosswalk, and the gap between it and the stop bar, feet. */
export const XW_HALF = 5
export const STOP_GAP = 4
export const STOP_BAR = 1.6

/** A leg as a coordinate system: s feet along the street from its mouth, o feet across it (right positive, looking away). */
export interface Frame {
  leg: Leg
  /** the curbs people cross between */
  a: Pt
  b: Pt
  /** along the crossing, a to b */
  u: Pt
  /** square to the crossing, away from the intersection */
  out: Pt
  /** where the model of this street ends */
  end: number
  /** vertices of the centreline with their stations and (mitred) normals */
  pts: { s: number; p: Pt; n: Pt }[]
}

export function makeFrame(leg: Leg, cross: [Pt, Pt] = leg.cross): Frame {
  const line = leg.line.filter((p, i, all) => i === 0 || dist(p, all[i - 1]) > 0.05)
  if (line.length < 2) line.push(add(line[0], mul(unit(leg.dir), Math.max(leg.run, 20))))
  const pts: Frame['pts'] = []
  // the crosswalk can lie well before the line starts: get there the way the first 30 feet run, not the first few inches
  const back = Math.max(...cross.map((c) => dot(sub(line[0], c), unit(sub(line[1], line[0])))))
  let s = 0
  if (back > 6) {
    let far = 30
    let i = 1
    while (i < line.length - 1 && dist(line[i], line[i - 1]) < far) far -= dist(line[i], line[i - 1]), i++
    const ahead = add(line[i - 1], mul(unit(sub(line[i], line[i - 1])), Math.min(far, dist(line[i], line[i - 1]))))
    line.unshift(add(line[0], mul(unit(sub(ahead, line[0])), -back - 12)))
    s = -back - 12
  }
  for (let i = 0; i < line.length; i++) {
    const before = i > 0 ? unit(sub(line[i], line[i - 1])) : unit(sub(line[1], line[0]))
    const after = i < line.length - 1 ? unit(sub(line[i + 1], line[i])) : before
    const mid = unit(add(before, after))
    const stretch = 1 / Math.max(0.6, dot(mid, before))
    if (i > 0) s += dist(line[i], line[i - 1])
    pts.push({ s, p: line[i], n: mul([-mid[1], mid[0]], stretch) })
  }
  const [a, b] = cross
  const u = unit(sub(b, a))
  const away: Pt = [u[1], -u[0]]
  const out = dot(away, leg.dir) > 0 ? away : mul(away, -1)
  return { leg, a, b, u, out, end: s, pts }
}

/** Ground position of station s, offset o. Runs on straight past either end. */
export function at(f: Frame, s: number, o: number): Pt {
  const { pts } = f
  let i = 1
  while (i < pts.length - 1 && pts[i].s < s) i++
  const p = pts[i - 1]
  const q = pts[i]
  const t = (s - p.s) / (q.s - p.s || 1)
  const c = add(p.p, mul(sub(q.p, p.p), t))
  const k = Math.max(0, Math.min(1, t))
  return add(c, mul(add(mul(p.n, 1 - k), mul(q.n, k)), o))
}

/** Unit direction of the street at station s, away from the intersection. */
export function heading(f: Frame, s: number): Pt {
  const i = Math.max(1, Math.min(f.pts.length - 1, f.pts.findIndex((p) => p.s >= s) || 1))
  return unit(sub(f.pts[i].p, f.pts[i - 1].p))
}

/** The line at offset o between two stations. */
export function lineAt(f: Frame, o: number, s0: number, s1: number): Pt[] {
  if (s1 <= s0) return [at(f, s0, o)]
  return [at(f, s0, o), ...f.pts.filter((p) => p.s > s0 + 1 && p.s < s1 - 1).map((p) => at(f, p.s, o)), at(f, s1, o)]
}

/** Station and offset of a point on the ground, measured against the nearest stretch of centreline. */
export function locate(f: Frame, p: Pt): { s: number; o: number } {
  let best = { s: 0, o: 0, d: Infinity }
  for (let i = 1; i < f.pts.length; i++) {
    const a = f.pts[i - 1]
    const b = f.pts[i]
    const d = unit(sub(b.p, a.p))
    const v = sub(p, a.p)
    const L = b.s - a.s
    const raw = dot(v, d)
    const t = Math.max(i === 1 ? -Infinity : 0, Math.min(i === f.pts.length - 1 ? Infinity : L, raw))
    const gap = dist(p, add(a.p, mul(d, t)))
    if (gap < best.d) best = { s: a.s + t, o: dot(v, [-d[1], d[0]]), d: gap }
  }
  return best
}

/** Station at which the middle of the crosswalk passes offset o. Skewed crossings start each lane at its own spot. */
export function crossingAt(f: Frame, o: number): number {
  const d = unit(sub(f.pts[1].p, f.pts[0].p))
  const n: Pt = [-d[1], d[0]]
  const A = sub(f.a, f.pts[0].p)
  const B = sub(f.b, f.pts[0].p)
  const oa = dot(A, n)
  const ob = dot(B, n)
  const sa = dot(A, d)
  const sb = dot(B, d)
  if (Math.abs(ob - oa) < 4) return Math.max(sa, sb) + f.pts[0].s
  const slope = Math.max(-1.2, Math.min(1.2, (sb - sa) / (ob - oa)))
  return f.pts[0].s + (sa + sb) / 2 + slope * (o - (oa + ob) / 2)
}

/** How far a crosswalk reaches along the street from its middle, allowing for skew. */
export function crossingReach(f: Frame) {
  const d = unit(sub(f.pts[1].p, f.pts[0].p))
  return XW_HALF / Math.max(0.6, Math.abs(dot(f.out, d)))
}

/** Where along the crossing (feet from a) the line at offset o passes. */
export function acrossAt(f: Frame, o: number): number {
  return dot(sub(at(f, crossingAt(f, o), o), f.a), f.u)
}
