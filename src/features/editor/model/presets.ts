import type { Leg, Strip, StripKind } from '../../../lib/types.ts'
import { DIET_LIMIT, centreIndex, fit, legWidth, moving, sameShape, sameStrips, sideDir, strain, total } from '../../../lib/lanes.ts'

export type PresetId = 'slim' | 'protected' | 'bike' | 'twoway' | 'swap' | 'diet' | 'fewer' | 'bus' | 'refuge' | 'sidewalk'

export interface Preset {
  id: PresetId
  title: string
  why: string
  strips: Strip[]
  /** something people should know before choosing it */
  mind?: string
}

export const PRESET_TITLES: Record<PresetId, string> = {
  slim: 'Slimmer lanes',
  protected: 'Protected bike lanes',
  bike: 'Painted bike lanes',
  twoway: 'Two-way bike path',
  swap: 'Bike lanes instead of some parking',
  diet: 'Road diet',
  fewer: 'One lane fewer',
  bus: 'Bus lanes',
  refuge: 'Refuge island',
  sidewalk: 'Wider sidewalks',
}

type Side = 'left' | 'right'
/** curb to centre */
type Edge = StripKind[]
type Bare = Omit<Strip, 'w'>

const EDGE: StripKind[] = ['parking', 'bike', 'buffer', 'walk']

/** Today's street, split into its two edges and the lanes in the middle. */
function split(strips: Strip[]) {
  let i = 0
  while (i < strips.length && EDGE.includes(strips[i].k)) i++
  let j = strips.length
  while (j > i && EDGE.includes(strips[j - 1].k)) j--
  const has = (part: Strip[], k: StripKind) => part.some((s) => s.k === k)
  const left = strips.slice(0, i)
  const right = strips.slice(j)
  return { core: strips.slice(i, j), parkL: has(left, 'parking'), parkR: has(right, 'parking'), bikeL: has(left, 'bike'), bikeR: has(right, 'bike') }
}

const busy = (leg: Leg) => leg.cls === 'PART' || leg.cls === 'MART'

/** Traffic says nothing about whether four lanes are needed until somebody has counted it. */
export const dietAllowed = (leg: Leg) => !leg.aadt || leg.aadt.n <= DIET_LIMIT

/**
 * Every ready-made layout that fits this street. Each is built from what is there today, keeps
 * parking unless it says otherwise, never touches the median side of a divided roadway, and is
 * given widths that add up to the curb-to-curb width with nothing under its minimum.
 */
export function presets(leg: Leg, today: Strip[], opts: { bikeSide?: Side } = {}): Preset[] {
  const width = legWidth(leg)
  const { core, parkL, parkR, bikeL, bikeR } = split(today)
  // the ready-made layouts all assume the whole street can be shared out, which tracks do not allow
  if (!core.length || today.some((s) => s.k === 'rail')) return []
  const flow = leg.flow
  const canL = leg.median !== 'left'
  const canR = leg.median !== 'right'
  const lanes = core.filter((s) => s.k === 'drive')
  const extra = busy(leg) || core.some((s) => s.k === 'bus') ? { drive: 10.5 } : {}

  const strip = (k: StripKind, side: Side, both = false): Bare => (k === 'bike' ? { k, d: both ? 'both' : sideDir(side, flow) } : { k })
  const build = (l: Edge, mid: Bare[], r: Edge, two?: Side): Strip[] | null => {
    if ((l.length && !canL) || (r.length && !canR)) return null
    const all: Bare[] = [...l.map((k) => strip(k, 'left', two === 'left')), ...mid, ...r.map((k) => strip(k, 'right', two === 'right')).reverse()]
    return fit(all.map((s) => ({ ...s, w: 0 })), width, extra)
  }
  /** the best-fitting of several ways to build the same idea */
  const best = (...options: (Strip[] | null)[]) =>
    options.filter((o): o is Strip[] => !!o).reduce<Strip[] | null>((a, b) => (!a || strain(b) < strain(a) - 0.01 ? b : a), null)

  const mid: Bare[] = core.map(({ k, d, isle }) => ({ k, ...(d ? { d } : {}), ...(isle ? { isle } : {}) }))
  const P = (on: boolean): Edge => (on ? ['parking'] : [])
  // what stands at each curb today, bike lanes included
  const nowL: Edge = [...P(parkL), ...(bikeL ? (['bike'] as Edge) : [])]
  const nowR: Edge = [...P(parkR), ...(bikeR ? (['bike'] as Edge) : [])]

  // one-way streets get one bike lane, on the driver's right unless there is one already or a median in the way
  const right: Side = flow === 'in' ? 'left' : 'right'
  const only: Side = leg.median ? (leg.median === 'left' ? 'right' : 'left') : bikeL !== bikeR ? (bikeL ? 'left' : 'right') : right
  const onL = !flow || only === 'left'
  const onR = !flow || only === 'right'

  const out: Preset[] = []
  const push = (id: PresetId, why: string, strips: Strip[] | null, mind?: string) => {
    if (!strips || sameShape(strips, today) && (id !== 'slim' || sameStrips(strips, today))) return
    if (out.some((p) => sameShape(p.strips, strips))) return
    out.push({ id, title: PRESET_TITLES[id], why, strips, ...(mind ? { mind } : {}) })
  }

  const shield = (park: boolean): Edge => ['bike', 'buffer', ...P(park)]
  const painted = (park: boolean): Edge => [...P(park), 'bike']
  const doored = (park: boolean): Edge => [...P(park), 'buffer', 'bike']
  const walkIf = (e: Edge, on: boolean): Edge => (on ? ['walk', ...e] : e)
  const bikes = (make: (park: boolean) => Edge, m: Bare[]) => build(onL ? make(parkL) : nowL, m, onR ? make(parkR) : nowR)

  const parked = (onL && parkL) || (onR && parkR)
  const many = !flow

  push(
    'protected',
    parked ? 'Parked cars and a striped buffer stand between riders and traffic.' : 'A striped buffer with posts keeps traffic out.',
    bikes(shield, mid),
  )
  push('bike', 'Next to moving traffic, so better on calmer streets.', best(bikes(painted, mid), bikes(doored, mid)))

  // four lanes to three: one each way and a shared turn lane, which carries about 20,000 vehicles a day
  if (!flow && lanes.length === 4 && !core.some((s) => s.k === 'turn' || s.k === 'median')) {
    const three: Bare[] = [{ k: 'drive', d: 'in' }, { k: 'turn', d: 'both', isle: 24 }, { k: 'drive', d: 'out' }]
    const strips = bikes(shield, three) ?? best(bikes(painted, three), build(walkIf(nowL, true), three, walkIf(nowR, true)), build(nowL, three, nowR))
    const n = leg.aadt?.n
    push(
      'diet',
      n && n <= DIET_LIMIT
        ? `Four lanes become three. That works up to about 20,000 vehicles a day, and this street carries ${(Math.round(n / 100) * 100).toLocaleString('en-US')}.`
        : 'Four lanes become three, with a turn lane and an island in the middle.',
      strips,
      n && n > DIET_LIMIT ? `This street carries about ${(Math.round(n / 100) * 100).toLocaleString('en-US')} vehicles a day. Three lanes usually work up to 20,000.` : undefined,
    )
  }

  // one-way traffic with a lane to spare
  if (flow && lanes.length >= 2) {
    const drop = lanes[only === 'left' ? 0 : lanes.length - 1]
    const less = core.filter((s) => s !== drop).map(({ k, d }) => ({ k, ...(d ? { d } : {}) }))
    const strips = best(bikes(shield, less), build(walkIf(nowL, only === 'left'), less, walkIf(nowR, only === 'right')))
    const each = leg.aadt ? leg.aadt.n / (leg.median ? 2 : 1) / (lanes.length - 1) : null
    push(
      'fewer',
      strips?.some((s) => s.k === 'bike') ? 'A travel lane becomes a protected bike lane.' : 'A travel lane becomes sidewalk.',
      strips,
      each && each > 9000 ? 'Traffic counts here are high for fewer lanes. Expect the city to ask for a study.' : undefined,
    )
  }

  // a bus lane is the curb-side travel lane, repainted
  {
    const swap = (list: Bare[], side: Side) => {
      const d = sideDir(side, flow)
      const at = list.map((_, i) => i).filter((i) => list[i].k === 'drive' && list[i].d === d)
      if (at.length < 2 || list.some((s) => s.k === 'bus' && s.d === d)) return list
      const i = side === 'left' ? at[0] : at[at.length - 1]
      return list.map((s, j) => (j === i ? { k: 'bus' as const, d } : s))
    }
    let m = mid
    if (onL && canL) m = swap(m, 'left')
    if (onR && canR) m = swap(m, 'right')
    if (m !== mid) push('bus', 'The travel lane by the curb is kept for buses, so they skip the queue.', build(nowL, m, nowR))
  }

  if (!flow && !core.some((s) => s.k === 'median' || s.isle)) {
    const turn = mid.findIndex((s) => s.k === 'turn' && s.d === 'both')
    const c = centreIndex(core)
    const m: Bare[] = turn >= 0 ? mid.map((s, i) => (i === turn ? { ...s, isle: 24 } : s)) : [...mid.slice(0, c), { k: 'median', isle: 24 }, ...mid.slice(c)]
    push('refuge', 'A place to wait halfway, so you cross one direction at a time.', build(nowL, m, nowR))
  }

  if (width >= 26) {
    const side = opts.bikeSide ?? 'right'
    const edge = (s: Side, park: boolean): Edge => (s === side ? ['bike', 'buffer', ...P(park)] : P(park))
    push('twoway', 'Both directions of bikes on one side, behind a buffer.', build(edge('left', parkL), mid, edge('right', parkR), side))
  }

  // trade one side of parking for bikes, only offered when keeping it all leaves no room
  if (!out.some((p) => p.id === 'protected') && (parkL || parkR)) {
    const names = flow
      ? [bikes(() => ['bike', 'buffer'], mid)]
      : [build(['bike', 'buffer'], mid, shield(parkR)), build(shield(parkL), mid, ['bike', 'buffer']), parkL && parkR ? null : build(['bike', 'buffer'], mid, ['bike', 'buffer']), build(['bike', 'buffer'], mid, ['bike', 'buffer'])]
    const strips = names.find(Boolean) ?? null
    const lost = strips ? today.filter((s) => s.k === 'parking').length - strips.filter((s) => s.k === 'parking').length : 0
    if (lost > 0) push('swap', many ? 'Protected lanes each way.' : 'A protected lane beside the curb.', strips, lost > 1 ? 'Takes out parking on both sides.' : 'Takes out parking on one side.')
  }

  push(
    'sidewalk',
    'Lanes keep to 10 ft and the rest goes back to people on foot.',
    best(build(walkIf(nowL, canL), mid, walkIf(nowR, canR)), build(walkIf(nowL, canL && only === 'left'), mid, walkIf(nowR, canR && only === 'right'))),
  )

  // the same street with nothing wider than it needs to be, and spare width used to keep parked and moving cars apart
  {
    const buf = (e: Edge): Edge => (e.length && e[e.length - 1] === 'parking' ? [...e, 'buffer'] : e.includes('bike') && !e.includes('buffer') ? ['parking', 'buffer', 'bike'].filter((k) => k === 'buffer' || e.includes(k as StripKind)) as Edge : e)
    const same = build(nowL, mid, nowR)
    const roomy = best(same, build(buf(nowL), mid, buf(nowR)), build(buf(nowL), mid, nowR), build(nowL, mid, buf(nowR)))
    if (roomy) {
      const was = Math.max(...today.filter((s) => s.k === 'drive').map((s) => s.w), 0)
      const now = Math.max(...roomy.filter((s) => s.k === 'drive').map((s) => s.w), 0)
      if (was - now >= 0.5) push('slim', `Travel lanes go from ${was} to ${now} ft. Drivers slow down when lanes are not extra wide.`, roomy)
    }
  }
  return out.filter((p) => Math.abs(total(p.strips) - width) < 0.11 && p.strips.some(moving))
}

/** Common street layouts, for putting today's street right in one tap. */
export function todayOptions(leg: Leg, now: Strip[]): Strip[][] {
  const width = legWidth(leg)
  const D = (d: 'in' | 'out' | 'both'): Bare => ({ k: 'drive', d })
  const p: Bare = { k: 'parking' }
  const T: Bare = { k: 'turn', d: 'both' }
  const f = leg.flow
  const mids: Bare[][] = f
    ? [1, 2, 3, 4].map((n) => Array.from({ length: n }, () => D(f)))
    : [[D('both')], [D('in'), D('out')], [D('in'), T, D('out')], [D('in'), D('in'), D('out'), D('out')], [D('in'), D('in'), T, D('out'), D('out')]]
  const out: { strips: Strip[]; bad: number }[] = []
  for (const m of mids)
    for (const [l, r] of [[1, 1], [1, 0], [0, 1], [0, 0]]) {
      if ((l && leg.median === 'left') || (r && leg.median === 'right')) continue
      const strips = fit([...(l ? [p] : []), ...m, ...(r ? [p] : [])].map((s) => ({ ...s, w: 0 })), width, { drive: 11, turn: 11 })
      if (!strips || sameShape(strips, now)) continue
      const wide = Math.max(...strips.filter((s) => s.k === 'drive').map((s) => s.w - (s.d === 'both' ? 8 : 0)))
      if (wide > 16) continue
      out.push({ strips, bad: strain(strips) })
    }
  return out.sort((a, b) => a.bad - b.bad).slice(0, 6).map((o) => o.strips)
}
