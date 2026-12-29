import { memo } from 'react'
import type { Crosswalk, Pt, Strip } from '@/lib/types'
import { add, dist, dot, mul, pathD } from '@/lib/geom'
import { hasDir, moving } from '@/lib/lanes'
import { at, crossingAt, crossingReach, heading, lineAt, STOP_BAR, STOP_GAP, XW_HALF, type Frame } from '../model/frame'
import { edges, isRefuge } from '../model/metrics'
import { C } from './palette'
import { Arrow, BikeMark, BusMark, Car, SplitArrow, Tree, TurnArrow } from './symbols'

/**
 * light: thin lines over the photo, so the real street shows through.
 * full: the street repainted, over the photo.
 * plan: markings only, on a road that is already drawn.
 */
export type Look = 'light' | 'full' | 'plan'

interface Props {
  /** prefix for gradient ids, so two drawings can share a page */
  uid: string
  frame: Frame
  strips: Strip[]
  xw: Crosswalk
  look: Look
  /** repaint the pavement under the crosswalk even when the rest stays light */
  freshWalk?: boolean
  /** traffic stops here, so there is a stop bar */
  stops: boolean
  /** how far up each curb a bump-out reaches, feet */
  clear?: { left: number; right: number }
}

const deg = (d: Pt) => (Math.atan2(d[1], d[0]) * 180) / Math.PI
/** the same scatter every time, so parked cars do not jump about while editing */
const dice = (a: number, b: number) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return v - Math.floor(v)
}

type Line = 'yellow2' | 'yellow' | 'twltl' | 'dash' | 'solid' | null
/** How the line between two neighbouring strips is painted. */
function divider(a: Strip, b: Strip): Line {
  const edge = (s: Strip) => s.k === 'median' || s.k === 'walk'
  if (edge(a) || edge(b)) return null
  if (a.k === 'turn' && a.d === 'both') return moving(b) ? 'twltl' : 'yellow'
  if (b.k === 'turn' && b.d === 'both') return moving(a) ? 'twltl' : 'yellow'
  if (hasDir(a.k) && hasDir(b.k)) {
    if (a.d === 'both' || b.d === 'both') return 'solid'
    if (a.d !== b.d) return 'yellow2'
    if (a.k === 'bus' || b.k === 'bus') return 'solid'
    return moving(a) && moving(b) ? 'dash' : 'solid'
  }
  return 'solid'
}

/** Whether parking belongs to the left-hand curb. It need not touch it: a bike lane can run between. */
function onLeft(strips: Strip[], i: number) {
  const lanes = (part: Strip[]) => part.filter((s) => s.k === 'drive' || s.k === 'turn' || s.k === 'bus').length
  const before = lanes(strips.slice(0, i)), after = lanes(strips.slice(i + 1))
  return before === after ? i < strips.length / 2 : before < after
}

export const Street = memo(function Street({ uid, frame: f, strips, xw, look, freshWalk, stops, clear }: Props) {
  const { leg } = f
  const id = `${uid}${leg.id}`
  const e = edges(leg, strips)
  const reach = crossingReach(f)
  const last = strips.length - 1
  // a line that nobody has painted stays that way until the lanes change
  const same = strips.length === leg.strips.length && strips.every((s, i) => s.k === leg.strips[i].k && s.d === leg.strips[i].d)
  const unpainted = (i: number, line: ReturnType<typeof divider>) => same && (line === 'yellow2' ? !!leg.plain : line === 'dash' && !!leg.bare?.includes(i))
  const light = look === 'light'
  const end = f.end
  /** lanes start behind the stop bar, each at its own spot when the crossing is skewed */
  const start = (o: number) => crossingAt(f, o) + reach + STOP_GAP + STOP_BAR
  /** on many small streets the centre line is only a short piece at the stop bar */
  const stop = (l: Line, o: number) => (same && leg.stub && l === 'yellow2' ? Math.min(end, Math.max(leg.stub, start(o) + 8)) : end)
  const room = end - start(0)
  const fade = Math.min(55, Math.max(12, room * 0.4))

  // everything dissolves toward the far end instead of stopping dead
  const g0 = at(f, end - fade, 0)
  const g1 = at(f, end, 0)
  const paint = (c: string) => `url(#${id}-${c})`
  const grad = (name: string, color: string, o = 1) => (
    <linearGradient key={name} id={`${id}-${name}`} gradientUnits="userSpaceOnUse" x1={g0[0]} y1={g0[1]} x2={g1[0]} y2={g1[1]}>
      <stop offset={0} stopColor={color} stopOpacity={o} />
      <stop offset={1} stopColor={color} stopOpacity={0} />
    </linearGradient>
  )

  const line = (o: number, s0 = start(o), s1 = end) => pathD(lineAt(f, o, s0, s1))
  const band = (o0: number, o1: number, from: (o: number) => number = start, s1 = end) => pathD([...lineAt(f, o0, from(o0), s1), ...lineAt(f, o1, from(o1), s1).reverse()], true)
  /** offsets of strip i, run out to the real curb at either side */
  const outer = (i: number): [number, number] => [i === 0 ? e[0] - 2 : e[i], i === last ? e[i + 1] + 2 : e[i + 1]]
  const mark = (s: number, o: number, d: Strip['d']) => ({ at: at(f, s, o), turn: deg(heading(f, s)) + (d === 'in' ? 180 : 0) })

  // ---- crosswalk ----
  const span = dist(f.a, f.b)
  // bars follow the street, unless the crosswalk runs nearly alongside it, as across a slip lane
  const steep = dot(f.out, heading(f, 0)) < 0.55
  const along = steep ? f.out : heading(f, 0)
  const lean = XW_HALF / Math.max(0.6, dot(f.out, along))
  const onWalk = (x: number, t: number): Pt => add(add(f.a, mul(f.u, x)), mul(along, (t * lean) / XW_HALF))
  const slab = (x0: number, x1: number, t0: number, t1: number) => pathD([onWalk(x0, t0), onWalk(x1, t0), onWalk(x1, t1), onWalk(x0, t1)], true)
  let walk = ''
  if (xw === 'ladder') {
    const n = Math.max(1, Math.floor((span - 1) / 4))
    const gap = span / n
    for (let i = 0; i < n; i++) walk += slab((i + 0.5) * gap - 1, (i + 0.5) * gap + 1, -XW_HALF, XW_HALF)
  } else if (xw === 'lines') for (const t of [-XW_HALF, XW_HALF - 1]) walk += slab(0, span, t, t + 1)

  if (room < 4)
    return walk ? <path d={walk} fill={C.white} opacity={0.95} /> : null

  const symbolAt = Math.min(room * 0.45, 34)
  const inbound = strips.map((_, i) => i).filter((i) => strips[i].d === 'in' && hasDir(strips[i].k))
  const w = light ? 0.42 : 0.5

  return (
    <g>
      <defs>
        {grad('w', C.white, light ? 0.85 : 1)}
        {grad('y', C.yellow, light ? 0.9 : 1)}
        {grad('g', C.bike, light ? 0.3 : 1)}
        {grad('r', C.bus, light ? 0.32 : 1)}
        {!light && grad('p', C.parkingBand)}
        {look === 'full' && grad('a', C.asphalt)}
        {!light && grad('m', C.planted)}
        {!light && grad('c', C.concrete)}
        {!light && grad('t', C.track)}
        {!light && grad('e', C.concreteEdge)}
        {light && grad('k', '#10241a', 0.3)}
      </defs>

      {look === 'full' && (
        <path d={pathD([onWalk(-3, -XW_HALF - 1.5), ...lineAt(f, e[0] - 2, start(e[0]) + 6, end), ...lineAt(f, e[last + 1] + 2, start(e[last + 1]) + 6, end).reverse(), onWalk(span + 3, -XW_HALF - 1.5)], true)} fill={paint('a')} />
      )}
      {freshWalk && look === 'light' && <path d={slab(-1, span + 1, -XW_HALF - 1.5, XW_HALF + 1.5)} fill={C.asphalt} opacity={0.94} />}

      {/* ---- surfaces ---- */}
      {strips.map((s, i) => {
        const [a, b] = outer(i)
        if (s.k === 'bike') return <path key={i} d={band(a, b)} fill={paint('g')} />
        if (s.k === 'bus') return <path key={i} d={band(a, b)} fill={paint('r')} />
        if (s.k === 'parking' && !light) {
          const from = onLeft(strips, i) ? clear?.left : clear?.right
          return <path key={i} d={band(a, b, (o) => Math.max(start(o) + 10, from ?? 0))} fill={paint('p')} />
        }
        return null
      })}

      {/* ---- lines between lanes ---- */}
      {light && strips.slice(1).map((s, i) => unpainted(i, divider(strips[i], s)) ? null : <path key={`k${i}`} d={line(e[i + 1], start(e[i + 1]), stop(divider(strips[i], s), e[i + 1]))} stroke={paint('k')} strokeWidth={0.95} fill="none" />)}
      {strips.slice(1).map((s, i) => {
        const o = e[i + 1]
        const l = divider(strips[i], s)
        if (!l || unpainted(i, l)) return null
        const yellow = { stroke: paint('y'), strokeWidth: w, fill: 'none' }
        const white = { stroke: paint('w'), strokeWidth: w, fill: 'none' }
        if (l === 'yellow2') return <path key={i} d={line(o - 0.5, start(o), stop(l, o)) + line(o + 0.5, start(o), stop(l, o))} {...yellow} />
        if (l === 'yellow') return <path key={i} d={line(o)} {...yellow} />
        if (l === 'twltl') {
          const inner = strips[i].d === 'both' && strips[i].k === 'turn' ? -0.5 : 0.5
          return (
            <g key={i}>
              <path d={line(o - inner)} {...yellow} />
              <path d={line(o + inner)} {...yellow} strokeDasharray="8 9" />
            </g>
          )
        }
        return <path key={i} d={line(o)} {...white} strokeDasharray={l === 'dash' ? '9 13' : undefined} />
      })}

      {/* ---- what is painted or built on each strip ---- */}
      {strips.map((s, i) => {
        const lo = e[i]
        const hi = e[i + 1]
        const mid = (lo + hi) / 2
        const s0 = start(mid)
        const stay = end - fade * 0.7

        if (s.k === 'parking') {
          const left = onLeft(strips, i)
          const from = Math.max(s0 + 10, (left ? clear?.left : clear?.right) ?? 0)
          const stalls: number[] = []
          for (let t = from; t + 20 < end - fade * 0.4; t += 20) stalls.push(t)
          const ticks = [...stalls, ...(stalls.length ? [stalls[stalls.length - 1] + 20] : [])]
          return (
            <g key={i}>
              {ticks.map((t) => (
                <path key={t} d={pathD([at(f, t, lo + (left ? 1 : 0)), at(f, t, hi - (left ? 0 : 1))])} stroke={C.white} strokeWidth={w * 0.85} opacity={(light ? 0.6 : 0.9) * Math.min(1, (end - t) / fade)} />
              ))}
              {!light && s.w >= 6.5 && stalls.filter((t) => dice(leg.id * 7 + i, t - from) < 0.62 && t + 20 < stay + 8).map((t) => <Car key={t} {...mark(t + 10, mid, left === (leg.flow !== 'out') ? 'in' : 'out')} tone={Math.floor(dice(t - from, i + leg.id) * 97)} />)}
            </g>
          )
        }
        if (s.k === 'buffer' && !light) {
          let hatch = ''
          for (let t = s0 + 3; t < end - 4; t += 6) hatch += pathD([at(f, t, lo + 0.3), at(f, t + Math.min(5, s.w), hi - 0.3)])
          const posts: Pt[] = []
          if (strips[i - 1]?.k === 'bike' || strips[i + 1]?.k === 'bike') for (let t = s0 + 2; t < stay; t += 12) posts.push(at(f, t, mid))
          return (
            <g key={i}>
              <path d={hatch} stroke={paint('w')} strokeWidth={0.45} fill="none" />
              {posts.map((p, j) => <Post key={j} p={p} />)}
            </g>
          )
        }
        if (s.k === 'median' || (s.isle && !light)) return light ? null : <Median key={i} f={f} s={s} lo={lo} hi={hi} end={end} reach={reach} paint={paint} stay={stay} w={w} />
        if (s.k === 'walk') {
          if (light) return null
          const [a, b] = outer(i)
          const inner = i === 0 ? hi : lo
          const from = (o: number) => crossingAt(f, o) - reach - 1
          const trees: Pt[] = []
          if (s.w >= 4.5) for (let t = s0 + 12; t < stay; t += 26) trees.push(at(f, t, mid))
          return (
            <g key={i}>
              <path d={band(a, b, from)} fill={paint('c')} />
              <path d={line(inner, from(inner))} stroke={paint('e')} strokeWidth={0.7} fill="none" />
              {trees.map((p, j) => <Tree key={j} at={p} r={Math.min(2.6, s.w * 0.36)} />)}
            </g>
          )
        }
        if (s.k === 'rail') {
          if (light) return null
          // 4 ft 8 1/2 in between the rails, one or two tracks
          const mids = s.w >= 18 ? [lo + s.w / 4, hi - s.w / 4] : [mid]
          return (
            <g key={i} stroke={paint('t')} fill="none">
              {mids.flatMap((m) => [-2.35, 2.35].map((g) => <path key={m + g} d={line(m + g)} strokeWidth={0.42} />))}
              {mids.map((m) => <path key={m} d={line(m)} strokeWidth={8} opacity={0.18} />)}
            </g>
          )
        }
        if (!hasDir(s.k) || !s.d) return null
        const o = light ? 0.8 : 0.95
        if (s.k === 'bike') {
          const marks: number[] = []
          for (let t = s0 + 9; t < stay - 4; t += 62) marks.push(t)
          const size = Math.min(1, s.w / 6)
          if (s.d === 'both')
            return (
              <g key={i}>
                <path d={line(mid)} stroke={paint('y')} strokeWidth={0.4} strokeDasharray="4 5" fill="none" />
                {marks.flatMap((t) => [<BikeMark key={`i${t}`} {...mark(t, mid - s.w / 4, 'in')} size={0.75} opacity={o} />, <BikeMark key={`o${t}`} {...mark(t + 14, mid + s.w / 4, 'out')} size={0.75} opacity={o} />])}
              </g>
            )
          return <g key={i}>{marks.map((t) => <BikeMark key={t} {...mark(t, mid, s.d)} size={size} opacity={o} />)}</g>
        }
        if (s.k === 'bus') {
          const marks: number[] = []
          for (let t = s0 + 14; t < stay - 6; t += 70) marks.push(t)
          return <g key={i}>{marks.map((t) => <BusMark key={t} {...mark(t, mid, s.d)} opacity={o} />)}</g>
        }
        if (s.k === 'turn') {
          const t = s0 + symbolAt + (s.isle ? s.isle : 0)
          if (t > stay) return null
          if (s.d === 'both')
            return (
              <g key={i}>
                <TurnArrow {...mark(t - 6, mid + 1.4, 'in')} size={0.8} opacity={o} />
                <TurnArrow {...mark(t + 6, mid - 1.4, 'out')} size={0.8} opacity={o} />
              </g>
            )
          // drivers coming in have the centre line on their left, which is the higher offset
          const right = s.to ? s.to === 'right' : s.d === 'in' && inbound.length > 1 && i === inbound[0]
          return <TurnArrow key={i} {...mark(t, mid, s.d)} right={right} opacity={o} />
        }
        if (s.d === 'both')
          return light ? null : (
            <g key={i}>
              <Arrow {...mark(s0 + symbolAt - 8, mid, 'in')} size={0.8} opacity={0.55} />
              <Arrow {...mark(s0 + symbolAt + 8, mid, 'out')} size={0.8} opacity={0.55} />
            </g>
          )
        if (s.also && s.d === 'in') return <SplitArrow key={i} {...mark(s0 + symbolAt, mid, s.d)} side={s.also} opacity={o} />
        return <Arrow key={i} {...mark(s0 + symbolAt, mid, s.d)} size={light ? 0.85 : 1} opacity={o} />
      })}

      {/* ---- stop bar and crosswalk ---- */}
      {stops && !light && inbound.filter((i) => strips[i].k !== 'bike' || strips[i].d === 'in').map((i) => {
        const back = (o: number) => crossingAt(f, o) + reach + STOP_GAP
        const [a, b] = [e[i] + 0.4, e[i + 1] - 0.4]
        return <path key={`s${i}`} d={pathD([at(f, back(a), a), at(f, back(b), b), at(f, back(b) + STOP_BAR, b), at(f, back(a) + STOP_BAR, a)], true)} fill={C.white} opacity={0.96} />
      })}
      {walk && <path d={walk} fill={C.white} opacity={light && !freshWalk ? 0.75 : 0.96} />}
      {!light && strips.map((s, i) => (isRefuge(s) ? <Refuge key={`r${i}`} f={f} lo={e[i]} hi={e[i + 1]} reach={reach} /> : null))}
    </g>
  )
})

export function Post({ p }: { p: Pt }) {
  return (
    <g>
      <circle cx={p[0] + 0.2} cy={p[1] + 0.3} r={0.75} fill={C.ink} opacity={0.3} />
      <circle cx={p[0]} cy={p[1]} r={0.68} fill={C.white} stroke={C.ink} strokeOpacity={0.45} strokeWidth={0.18} />
    </g>
  )
}

function Median({ f, s, lo, hi, end, reach, paint, stay, w }: { f: Frame; s: Strip; lo: number; hi: number; end: number; reach: number; paint: (c: string) => string; stay: number; w: number }) {
  const mid = (lo + hi) / 2
  const inset = Math.min(0.6, s.w * 0.1)
  const from = crossingAt(f, mid) + reach + 0.6
  const to = s.isle ? Math.min(end, from + s.isle) : end
  const a = lo + inset
  const b = hi - inset
  const trees: Pt[] = []
  if (s.w >= 5) for (let t = from + 7; t < Math.min(stay, to - 4); t += 17) trees.push(at(f, t, mid))
  const curb = !s.isle || s.k === 'median'
  let hatch = ''
  if (s.isle && s.k === 'median') for (let t = to + 5; t < end - 4; t += 9) hatch += pathD([at(f, t, a), at(f, t + s.w, b)])
  return (
    <g>
      {curb && s.isle && (
        <>
          <path d={pathD(lineAt(f, lo, to - 2, end)) + pathD(lineAt(f, hi, to - 2, end))} stroke={paint('y')} strokeWidth={w} fill="none" />
          <path d={hatch} stroke={paint('y')} strokeWidth={0.5} fill="none" />
        </>
      )}
      <path d={pathD([...lineAt(f, a, from, to), ...(s.isle ? [at(f, to + 3, mid)] : []), ...lineAt(f, b, from, to).reverse()], true)} fill={paint('m')} stroke={paint('e')} strokeWidth={1} strokeLinejoin="round" />
      {trees.map((p, i) => <Tree key={i} at={p} r={Math.min(2.8, s.w * 0.3)} />)}
    </g>
  )
}

/** Where the crosswalk passes through an island: a level path with bumpy warning strips, and a nose that shelters it. */
function Refuge({ f, lo, hi, reach }: { f: Frame; lo: number; hi: number; reach: number }) {
  const inset = Math.min(0.6, (hi - lo) * 0.1)
  const a = lo + inset
  const b = hi - inset
  const mid = (a + b) / 2
  const c = (o: number) => crossingAt(f, o)
  const quad = (o0: number, o1: number, t0: number, t1: number) => pathD([at(f, c(o0) + t0, o0), at(f, c(o0) + t1, o0), at(f, c(o1) + t1, o1), at(f, c(o1) + t0, o1)], true)
  return (
    <g>
      <path d={quad(a, b, -reach, reach + 0.6)} fill={C.concrete} />
      <path d={quad(a + 0.2, a + 1.5, -reach + 0.6, reach - 0.4) + quad(b - 1.5, b - 0.2, -reach + 0.6, reach - 0.4)} fill={C.tactile} />
      <path
        d={pathD([at(f, c(a) - reach, a), at(f, c(a) - reach - 2.5, a + 0.3), at(f, c(mid) - reach - 5.5, mid), at(f, c(b) - reach - 2.5, b - 0.3), at(f, c(b) - reach, b)], true)}
        fill={C.planted}
        stroke={C.concreteEdge}
        strokeWidth={1}
        strokeLinejoin="round"
      />
    </g>
  )
}
