import type { Crosswalk, Design, Leg, LegState, Strip, StripKind, View } from './types.ts'

export interface Kind {
  id: StripKind
  label: string
  /** a rule of thumb in plain words, after the NACTO Urban Street Design Guide */
  hint: string
}

export const KINDS: Kind[] = [
  { id: 'drive', label: 'Travel lane', hint: '10 ft suits most city streets, 11 ft where buses or trucks run. Wider lanes invite speeding.' },
  { id: 'turn', label: 'Turn lane', hint: '10 ft is enough for a turn lane.' },
  { id: 'bus', label: 'Bus lane', hint: '11 to 12 ft. Buses need a little more room than cars.' },
  { id: 'bike', label: 'Bike lane', hint: '6 ft lets people ride side by side or pass. 5 ft is the least that works.' },
  { id: 'parking', label: 'Parking', hint: '7 to 8 ft. Bump-outs take their space from here.' },
  { id: 'buffer', label: 'Buffer', hint: '2 to 3 ft of striped space, with posts, protects a bike lane from traffic or car doors.' },
  { id: 'median', label: 'Median', hint: '6 ft or more gives people a safe place to wait partway across.' },
  { id: 'walk', label: 'Wider sidewalk', hint: 'Pavement given back to people: trees, benches, bus stops, shorter crossings.' },
  { id: 'rail', label: 'Light rail tracks', hint: 'Trains run here. The tracks keep their width, and nobody can wait on them.' },
]
export const kind = (k: StripKind) => KINDS.find((x) => x.id === k)!

/** Four-lane streets below this many vehicles a day usually work with three lanes. */
export const DIET_LIMIT = 20000

export interface Limits {
  min: number
  ideal: number
  max: number
}
const LIMITS: Record<StripKind, Limits> = {
  drive: { min: 9, ideal: 10, max: 11 },
  turn: { min: 9, ideal: 10, max: 11 },
  parking: { min: 7, ideal: 8, max: 9 },
  bike: { min: 5, ideal: 6, max: 8 },
  bus: { min: 10, ideal: 11, max: 12 },
  buffer: { min: 2, ideal: 3, max: 6 },
  median: { min: 6, ideal: 8, max: 20 },
  walk: { min: 2, ideal: 6, max: 20 },
  rail: { min: 11, ideal: 24, max: 26 },
}
/** Least, best and most width for a strip. Lanes shared by both directions need more. */
export function limits(s: Pick<Strip, 'k' | 'd'> & { w?: number }): Limits {
  // tracks already laid do not move to make room
  if (s.k === 'rail' && s.w) return { min: s.w, ideal: s.w, max: s.w }
  if (s.d === 'both' && s.k === 'bike') return { min: 8, ideal: 10, max: 12 }
  if (s.d === 'both' && s.k === 'drive') return { min: 10, ideal: 14, max: 18 }
  return LIMITS[s.k]
}

export const hasDir = (k: StripKind) => k === 'drive' || k === 'turn' || k === 'bike' || k === 'bus'
export const moving = (s: Strip) => s.k === 'drive' || s.k === 'turn' || s.k === 'bus'
export const total = (s: Strip[]) => s.reduce((n, x) => n + x.w, 0)
export const tenth = (v: number) => Math.round(v * 10) / 10
export const legWidth = (leg: Pick<Leg, 'lo' | 'hi'>) => tenth(leg.hi - leg.lo)
export const sameStrips = (a: Strip[], b: Strip[]) =>
  a.length === b.length && a.every((s, i) => s.k === b[i].k && s.d === b[i].d && Math.abs(s.w - b[i].w) < 0.05 && !!s.isle === !!b[i].isle)
export const sameShape = (a: Strip[], b: Strip[]) => a.length === b.length && a.every((s, i) => s.k === b[i].k && s.d === b[i].d && !!s.isle === !!b[i].isle)

/** Which way traffic keeping right travels on each side of a street, looking away from the intersection. */
export const sideDir = (side: 'left' | 'right', flow: Leg['flow']): 'in' | 'out' => flow ?? (side === 'left' ? 'in' : 'out')

type Weights = Partial<Record<StripKind, number>>
/** what grows first when there is room, and what gives way first when there is not */
const GROW: StripKind[] = ['drive', 'turn', 'bus', 'bike', 'parking', 'buffer', 'median', 'walk']
const SPREAD: StripKind[] = ['bike', 'buffer', 'median', 'walk', 'parking', 'bus', 'drive', 'turn']
const YIELD: StripKind[] = ['drive', 'turn', 'walk', 'buffer', 'median', 'parking', 'bus', 'bike']

/** Add half-foot steps to strips in turn until each reaches its cap or the width runs out. Works in tenths of a foot. */
function grow(s: Strip[], w: number[], left: number, order: StripKind[], cap: (s: Strip) => number, skip?: (i: number) => boolean) {
  for (const k of order) {
    const at = s.map((_, i) => i).filter((i) => s[i].k === k && !skip?.(i))
    for (let on = true; on && left > 0; ) {
      on = false
      for (const i of at) {
        const step = Math.min(5, left, Math.round(cap(s[i]) * 10) - w[i])
        if (step <= 0) continue
        w[i] += step
        left -= step
        on = true
      }
    }
  }
  return left
}

/**
 * Give a list of strips widths that add up to the street exactly. Everything gets its minimum
 * first, then grows toward its best width, then toward its most. Null when it cannot fit.
 */
export function fit(strips: Strip[], width: number, extra: Weights = {}): Strip[] | null {
  const w = strips.map((s) => limits(s).min * 10)
  let left = Math.round(width * 10) - w.reduce((a, b) => a + b, 0)
  if (left < 0 || !strips.length) return null
  left = grow(strips, w, left, GROW, (s) => extra[s.k] ?? limits(s).ideal)
  left = grow(strips, w, left, SPREAD, (s) => limits(s).max)
  if (left > 0) {
    // more street than the lanes need: let the least harmful strip take it
    const to = (['walk', 'median', 'buffer', 'parking', 'drive', 'turn', 'bus', 'bike'] as StripKind[]).find((k) => strips.some((s) => s.k === k))!
    left = grow(strips, w, left, [to], () => Infinity)
  }
  return strips.map((s, i) => ({ ...s, w: w[i] / 10 }))
}

/** How far a layout is from everybody having the width they want. Lower is better. */
export function strain(strips: Strip[]) {
  return strips.reduce((n, s) => {
    const l = limits(s)
    const over = s.k === 'drive' || s.k === 'turn' ? 2.2 : 1
    return n + Math.max(0, l.ideal - s.w) + Math.max(0, s.w - l.max) * over
  }, 0)
}

// ---------- edits. Every one keeps the total the same, so a layout always spans curb to curb ----------

export type Edit = { ok: true; strips: Strip[]; sel: number; note?: string } | { ok: false; why: string }

/** Least width something may be dragged to. Below its minimum it is allowed, but flagged. */
const floor = (s: Strip) => (s.k === 'buffer' || s.k === 'walk' ? 1 : s.k === 'bike' || s.k === 'median' ? 3 : 6)

/** Room that could be found by narrowing the other strips, first to their best width and then to their minimum. */
export function spare(strips: Strip[], except = -1) {
  const sum = (to: 'ideal' | 'min') => tenth(strips.reduce((n, s, i) => (i === except ? n : n + Math.max(0, s.w - limits(s)[to])), 0))
  return { easy: sum('ideal'), most: sum('min') }
}

function take(strips: Strip[], amount: number, except: (i: number) => boolean) {
  const w = strips.map((s) => Math.round(s.w * 10))
  let need = Math.round(amount * 10)
  for (const to of ['max', 'ideal', 'min'] as const)
    for (const k of YIELD) {
      const at = strips.map((_, i) => i).filter((i) => strips[i].k === k && !except(i))
      for (let on = true; on && need > 0; ) {
        on = false
        for (const i of at) {
          const step = Math.min(5, need, w[i] - limits(strips[i])[to] * 10)
          if (step <= 0) continue
          w[i] -= step
          need -= step
          on = true
        }
      }
    }
  return { strips: strips.map((s, i) => ({ ...s, w: w[i] / 10 })), short: need / 10 }
}

/** Hand width to the other strips: whoever is short first, then the neighbours. */
function give(strips: Strip[], amount: number, near: number, except: (i: number) => boolean) {
  const w = strips.map((s) => Math.round(s.w * 10))
  let left = Math.round(amount * 10)
  left = grow(strips, w, left, GROW, (s) => limits(s).ideal, except)
  if (left > 0) {
    const next = strips
      .map((s, i) => ({ s, i }))
      .filter(({ i }) => !except(i))
      .sort((a, b) => Number(a.s.k === 'rail') - Number(b.s.k === 'rail') || Math.abs(a.i - near) - Math.abs(b.i - near) || GROW.indexOf(a.s.k) - GROW.indexOf(b.s.k))
    for (const { s, i } of next) {
      const step = Math.min(left, Math.max(0, Math.round(limits(s).max * 10) - w[i]))
      w[i] += step
      left -= step
    }
    if (left > 0 && next.length) w[next[0].i] += left
  }
  return strips.map((s, i) => ({ ...s, w: w[i] / 10 }))
}

/** Move the line between strip i and the next one so strip i becomes `w` wide. */
export function dragLine(strips: Strip[], i: number, w: number): Strip[] {
  const sum = strips[i].w + strips[i + 1].w
  const at = tenth(Math.max(Math.min(floor(strips[i]), strips[i].w), Math.min(sum - Math.min(floor(strips[i + 1]), strips[i + 1].w), w)))
  return strips.map((s, j) => (j === i ? { ...s, w: at } : j === i + 1 ? { ...s, w: tenth(sum - at) } : s))
}

export function setWidth(strips: Strip[], i: number, w: number): Edit {
  const d = tenth(w - strips[i].w)
  if (strips.length < 2) return { ok: false, why: 'This is the only lane, so it fills the street.' }
  if (w < floor(strips[i])) return { ok: false, why: `That is as narrow as it goes.` }
  let out: Strip[]
  if (d > 0) {
    const t = take(strips, d, (j) => j === i)
    if (t.short > 0) return { ok: false, why: 'The other lanes are already as narrow as they can be.' }
    out = t.strips
  } else out = give(strips, -d, i, (j) => j === i)
  return { ok: true, strips: out.map((s, j) => (j === i ? { ...s, w: tenth(w) } : s)), sel: i }
}

export function removeStrip(strips: Strip[], i: number): Edit {
  if (strips.length < 2) return { ok: false, why: 'A street needs at least one lane.' }
  const rest = strips.filter((_, j) => j !== i)
  return { ok: true, strips: give(rest, strips[i].w, i - 0.5, () => false), sel: Math.min(i, rest.length - 1) }
}

export function moveStrip(strips: Strip[], from: number, to: number): Strip[] {
  const out = [...strips]
  const [s] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(out.length, to)), 0, s)
  return out
}

/** Put a new strip in at index `at`, taking the room from the others. */
export function insertStrip(strips: Strip[], at: number, s: Omit<Strip, 'w'>): Edit {
  const l = limits(s)
  const room = spare(strips)
  if (room.most < l.min) {
    const name = kind(s.k).label.toLowerCase()
    return { ok: false, why: `A ${name} needs ${l.min} ft and only ${Math.floor(room.most * 2) / 2 || 'none'}${room.most >= 0.5 ? ' ft' : ''} can be found. Remove a lane or some parking first.` }
  }
  const w = tenth(Math.min(l.ideal, Math.max(l.min, room.easy)))
  const out = take(strips, w, () => false).strips
  out.splice(at, 0, { ...s, w })
  return { ok: true, strips: out, sel: at }
}

export function setKind(strips: Strip[], i: number, k: StripKind, flow: Leg['flow']): Edit {
  const cur = strips[i]
  if (cur.k === k) return { ok: true, strips, sel: i }
  const next: Strip = { k, w: cur.w }
  if (hasDir(k)) next.d = cur.d ?? sideDir(i < strips.length / 2 ? 'left' : 'right', flow)
  if (next.d === 'both' && k !== 'turn' && k !== 'bike') next.d = sideDir(i < strips.length / 2 ? 'left' : 'right', flow)
  const l = limits(next)
  const w = Math.max(l.min, Math.min(k === 'walk' || k === 'median' ? l.max : l.ideal, cur.w))
  const swapped = strips.map((s, j) => (j === i ? next : s))
  if (w === cur.w || strips.length < 2) return { ok: true, strips: swapped, sel: i }
  const out = setWidth(swapped, i, w)
  if (out.ok) return out
  return { ok: false, why: `A ${kind(k).label.toLowerCase()} needs at least ${l.min} ft. Make room first.` }
}

/** Where traffic changes direction: the index of the first strip on the outbound side. */
export function centreIndex(strips: Strip[]) {
  const i = strips.findIndex((s) => moving(s) && s.d !== 'in')
  if (i >= 0) return i
  const last = strips.findLastIndex((s) => moving(s))
  return last + 1
}

/** One tap to add something in the place it usually goes. */
export function quickAdd(strips: Strip[], k: StripKind, leg: Pick<Leg, 'flow' | 'median'>): Edit {
  const curbL = strips[0]?.k === 'walk' ? 1 : 0
  const curbR = strips.length - (strips.at(-1)?.k === 'walk' ? 1 : 0)
  const mid = Math.floor(strips.length / 2)
  const has = (side: 'left' | 'right', what: StripKind) => (side === 'left' ? strips.slice(0, Math.max(1, mid)) : strips.slice(mid)).some((s) => s.k === what)
  // the side people keep to when riding or driving with traffic; never against a median
  const keep: 'left' | 'right' = leg.flow === 'in' ? 'left' : 'right'
  const order: ('left' | 'right')[] = leg.median ? [leg.median === 'left' ? 'right' : 'left'] : keep === 'left' ? ['left', 'right'] : ['right', 'left']
  const side = order.find((s) => !has(s, k)) ?? order[0]

  if (k === 'bus') {
    // a bus lane is nearly always today's curb-side travel lane, repainted
    for (const s of order) {
      const d = sideDir(s, leg.flow)
      const lanes = strips.map((_, i) => i).filter((i) => strips[i].k === 'drive' && strips[i].d === d)
      if (lanes.length < 2) continue
      const i = s === 'left' ? lanes[0] : lanes[lanes.length - 1]
      if (strips.some((x) => x.k === 'bus' && x.d === d)) continue
      const e = setKind(strips, i, 'bus', leg.flow)
      if (e.ok) return { ...e, note: 'The travel lane by the curb is now a bus lane' }
    }
  }
  if (k === 'median') {
    const t = strips.findIndex((s) => (s.k === 'turn' && s.d === 'both') || s.k === 'median')
    if (t >= 0) {
      if (strips[t].isle) return { ok: false, why: 'This street already has a refuge island.' }
      return { ok: true, strips: strips.map((s, i) => (i === t ? { ...s, isle: 24 } : s)), sel: t, note: strips[t].k === 'turn' ? 'The island sits at the head of the turn lane' : undefined }
    }
    if (leg.flow) return { ok: false, why: 'A refuge island goes between two directions of traffic. This street runs one way.' }
    return insertStrip(strips, centreIndex(strips), { k: 'median', isle: 24 })
  }
  if (k === 'turn') {
    if (leg.flow) return insertStrip(strips, keep === 'left' ? curbL : curbR, { k: 'turn', d: leg.flow })
    return insertStrip(strips, centreIndex(strips), { k: 'turn', d: 'both' })
  }
  if (k === 'drive') {
    if (leg.flow) return insertStrip(strips, centreIndex(strips), { k: 'drive', d: leg.flow })
    const n = (d: string) => strips.filter((s) => s.k === 'drive' && s.d === d).length
    return insertStrip(strips, centreIndex(strips), { k: 'drive', d: n('in') < n('out') ? 'in' : 'out' })
  }
  if (k === 'buffer') {
    // beside a bike lane if there is one without, otherwise between parked and moving cars
    const wants = (i: number) => {
      const a = strips[i - 1]
      const b = strips[i]
      if (!a || !b || a.k === 'buffer' || b.k === 'buffer') return 0
      if ((a.k === 'bike') !== (b.k === 'bike') && a.k !== 'walk' && b.k !== 'walk') return 2
      return (a.k === 'parking') !== (b.k === 'parking') ? 1 : 0
    }
    let best = 0
    let at = -1
    for (let i = 1; i < strips.length; i++) if (wants(i) > best) [best, at] = [wants(i), i]
    return insertStrip(strips, at < 0 ? (side === 'left' ? curbL : curbR) : at, { k: 'buffer' })
  }
  if (k === 'bike') {
    const d = sideDir(side, leg.flow)
    const at = side === 'left' ? curbL : curbR
    const curb = insertStrip(strips, at, { k: 'bike', d })
    if (!curb.ok) return curb
    // with room to spare it goes by the curb behind a buffer; otherwise next to moving traffic, clear of car doors
    const room = spare(curb.strips, curb.sel)
    if (room.most >= 2) {
      const b = insertStrip(curb.strips, side === 'left' ? at + 1 : at, { k: 'buffer' })
      if (b.ok) return { ...b, sel: side === 'left' ? at : at + 1, note: 'Bike lane by the curb, with a buffer' }
    }
    const next = strips[side === 'left' ? at : at - 1]
    if (next?.k === 'parking') return insertStrip(strips, side === 'left' ? at + 1 : at - 1, { k: 'bike', d })
    return curb
  }
  if (k === 'walk') {
    const free = order.filter((s) => (s === 'left' ? strips[0] : strips.at(-1))?.k !== 'walk')
    if (!free.length) return { ok: false, why: 'Both sides already have a wider sidewalk. Drag its edge to change the width.' }
    return insertStrip(strips, free[0] === 'left' ? 0 : strips.length, { k: 'walk' })
  }
  if (k === 'parking' && order.every((s) => has(s, 'parking'))) return { ok: false, why: 'Both sides already have parking.' }
  return insertStrip(strips, side === 'left' ? curbL : curbR, hasDir(k) ? { k, d: sideDir(side, leg.flow) } : { k })
}

// ---------- what a street looks like in a given view ----------

export interface LegView {
  strips: Strip[]
  xw: Crosswalk
  cross: Leg['cross']
  /** changed by the person in this layer */
  edited: boolean
}

export function legView(leg: Leg, design: Design, view: View): LegView {
  const today: LegState = design.today?.[leg.id] ?? {}
  const plan: LegState = (view === 'proposed' && design.plan?.[leg.id]) || {}
  return {
    strips: plan.strips ?? today.strips ?? leg.strips,
    xw: plan.xw ?? today.xw ?? leg.xw,
    cross: plan.cross ?? today.cross ?? leg.cross,
    edited: view === 'proposed' ? !!design.plan?.[leg.id] : !!(today.strips || today.xw || today.cross),
  }
}
