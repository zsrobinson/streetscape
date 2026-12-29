import type { Bump, Design, Leg, LegState, Site, Strip } from '../../../lib/types.ts'
import { dot } from '../../../lib/geom.ts'
import { legView, moving } from '../../../lib/lanes.ts'
import { makeFrame } from './frame.ts'
import { measure } from './metrics.ts'
import { bumpClash, bumpDepth, cornerSide, newBump } from './items.ts'
import { rightOf } from './names.ts'
import { dietAllowed, presets, PRESET_TITLES, type Preset, type PresetId } from './presets.ts'

export type Goal = 'all' | 'short' | 'bikes' | 'slow' | 'bus'
const list = (xs: string[]) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

export const GOALS: { id: Goal; label: string; hint: string }[] = [
  { id: 'all', label: 'A bit of everything', hint: 'Shorter crossings, calmer lanes, bikes where they fit' },
  { id: 'short', label: 'Shorter crossings', hint: 'Bump-outs, islands and bold crosswalks' },
  { id: 'bikes', label: 'Room for bikes', hint: 'Protected lanes where the width allows' },
  { id: 'slow', label: 'Slower cars', hint: 'Slimmer lanes and tighter corners' },
  { id: 'bus', label: 'Better buses', hint: 'Lanes kept clear for buses on the wide streets' },
]

const WANT: Record<Goal, PresetId[]> = {
  all: ['diet', 'protected', 'fewer', 'refuge', 'bike', 'slim'],
  short: ['diet', 'refuge', 'sidewalk', 'slim'],
  bikes: ['diet', 'protected', 'fewer', 'twoway', 'bike', 'swap', 'slim'],
  slow: ['diet', 'refuge', 'slim', 'sidewalk'],
  bus: ['bus', 'slim'],
}

export interface Outcome {
  goal: Goal
  design: Design
  /** what changed, most important first, in plain words */
  notes: string[]
  /** nothing on this intersection needed changing */
  empty: boolean
}

/** Does a preset hold up well enough to be offered unasked? */
function sound(leg: Leg, p: Preset, goal: Goal) {
  if (p.id === 'diet') return !!leg.aadt && dietAllowed(leg)
  if (p.id === 'fewer') return !!leg.aadt && !p.mind
  if (p.id === 'bus') return !p.mind
  // paint alone is no comfort on a fast street, unless riders asked
  if (p.id === 'bike') return goal === 'bikes' || (leg.speed ?? 25) < 30
  if (p.id === 'sidewalk') return p.strips.every((s) => s.k !== 'walk' || s.w >= 3)
  return true
}

/** The same street on both sides of the intersection should get the same treatment. */
function groups(site: Site) {
  const by = new Map<string, Leg[]>()
  for (const leg of site.legs) by.set(leg.name, [...(by.get(leg.name) ?? []), leg])
  return [...by.values()]
}

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/**
 * A sensible, valid proposal for the whole intersection, built from today's streets.
 * Replaces an earlier suggestion; keeps corrections to today and anything placed by hand.
 */
export function suggest(site: Site, d: Design, goal: Goal): Outcome {
  const today = site.legs.map((leg) => legView(leg, d, 'existing'))
  const plan: Record<number, LegState> = {}
  const chosen: { leg: Leg; preset: Preset }[] = []
  // a bump-out that stays must not end up in a lane
  const kept = d.items.filter((it): it is Bump => it.kind === 'bump' && (it.built || !it.auto))
  const fits = (leg: Leg, strips: Strip[]) =>
    kept.every((b) => {
      const c = site.corners[b.corner]
      if (!c?.ok || (c.legA !== leg.id && c.legB !== leg.id)) return true
      const [side, depth] = [cornerSide(site, c.id, makeFrame(leg)), c.legA === leg.id ? b.dA : b.dB]
      return !bumpClash(strips, side, depth) || !!bumpClash(today[leg.id].strips, side, depth)
    })

  for (const legs of groups(site)) {
    const axis = rightOf(legs[0].dir)
    const offers = legs.map((leg) => {
      const f = makeFrame(leg, today[leg.id].cross)
      const longest = (strips: Strip[]) => measure(f, strips, []).longest
      // moving a median that is already there can leave a longer walk on one side of it
      const limit = longest(today[leg.id].strips) + 0.3
      return presets(leg, today[leg.id].strips, { bikeSide: dot(rightOf(leg.dir), axis) >= 0 ? 'right' : 'left' }).filter((p) => sound(leg, p, goal) && longest(p.strips) <= limit && fits(leg, p.strips))
    })
    const want = WANT[goal]
    // the first idea that works on every block of this street; failing that, the best each block can do
    const shared = want.find((id) => offers.every((o) => o.some((p) => p.id === id)))
    legs.forEach((leg, i) => {
      const id = shared ?? want.find((w) => offers[i].some((p) => p.id === w))
      const preset = offers[i].find((p) => p.id === id)
      if (preset) chosen.push({ leg, preset })
    })
  }
  for (const { leg, preset } of chosen) plan[leg.id] = { strips: preset.strips }

  let walks = 0
  for (const leg of site.legs) {
    const strips = plan[leg.id]?.strips ?? today[leg.id].strips
    const wide = strips.filter((s: Strip) => s.k === 'drive').length >= 4 && !strips.some((s) => s.k === 'median' || s.isle)
    // paint alone does not make a wide street without a signal safe to cross
    if (today[leg.id].xw === 'ladder' || !strips.some(moving) || (wide && site.control !== 'signal' && !leg.stop)) continue
    plan[leg.id] = { ...plan[leg.id], xw: 'ladder' }
    walks++
  }
  // a crosswalk moved by hand stays where it was put
  for (const [id, s] of Object.entries(d.plan ?? {})) if (s.cross) plan[Number(id)] = { ...plan[Number(id)], cross: s.cross }

  const items = d.items.filter((it) => it.built || !it.auto)
  const taken = new Set(items.filter((it) => it.kind === 'bump').map((it) => (it as Bump).corner))
  let bumps = 0
  for (const c of site.corners) {
    if (!c.ok || taken.has(c.id)) continue
    const depth = (id: number) => {
      const strips = plan[id]?.strips ?? today[id].strips
      return bumpDepth(strips, cornerSide(site, c.id, makeFrame(site.legs[id])))
    }
    const dA = depth(c.legA)
    const dB = depth(c.legB)
    if (Math.max(dA, dB) < 3) continue
    items.push(newBump(c.id, { dA, dB }, { id: `s${c.id}`, auto: true, r: goal === 'slow' ? 8 : 10 }))
    bumps++
  }

  const notes: string[] = []
  const said = new Map<PresetId, Set<string>>()
  for (const { leg, preset } of chosen) said.set(preset.id, (said.get(preset.id) ?? new Set()).add(leg.name))
  for (const id of WANT[goal]) if (said.has(id)) notes.push(`${PRESET_TITLES[id]} on ${list([...said.get(id)!])}`)
  if (bumps) notes.push(count(bumps, 'bump-out'))
  if (walks) notes.push(count(walks, 'high-visibility crosswalk'))
  const minds = [...new Set(chosen.map((c) => c.preset.mind).filter((m): m is string => !!m))]
  notes.push(...minds)

  return { goal, design: { ...d, items, plan }, notes, empty: !chosen.length && !bumps && !walks }
}
