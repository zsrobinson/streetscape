import type { Leg, Pt, Site, Strip, StripKind } from '../../../lib/types.ts'

const EIGHT = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'] as const
const FOUR = ['east', 'south', 'west', 'north'] as const
const turn = (v: Pt, n: number) => ((Math.round((Math.atan2(v[1], v[0]) / Math.PI) * (n / 2)) % n) + n) % n

/** The direction a vector points in, to the nearest of eight. The map's y runs south. */
export const compass = (v: Pt) => EIGHT[turn(v, 8)]
export const compass4 = (v: Pt) => FOUR[turn(v, 4)]
export const rightOf = (dir: Pt): Pt => [-dir[1], dir[0]]

/** "north side": which side of the intersection a street leaves from. */
export const sideName = (leg: Pick<Leg, 'dir'>) => `${compass(leg.dir)} side`
export const curbName = (leg: Pick<Leg, 'dir'>, side: 'left' | 'right') => {
  const r = rightOf(leg.dir)
  return compass4(side === 'right' ? r : [-r[0], -r[1]])
}
/** "northbound", for traffic moving in or out along a leg. */
export const bound = (leg: Pick<Leg, 'dir'>, d: 'in' | 'out') => `${compass4(d === 'out' ? leg.dir : [-leg.dir[0], -leg.dir[1]])}bound`

export function dirWords(leg: Pick<Leg, 'dir'>, s: Pick<Strip, 'd'>) {
  if (s.d === 'both') return 'both ways'
  return s.d ? bound(leg, s.d) : ''
}

/** A cross-section reads left to right the way the street lies on the map: west to east, or north to south. */
export function flipped(leg: Pick<Leg, 'dir'>) {
  const r = rightOf(leg.dir)
  return Math.abs(r[0]) > 0.42 ? r[0] < 0 : r[1] < 0
}

/** Legs that need more than a name to be told apart: which way a divided roadway runs. */
export function legTitle(site: Site, leg: Leg) {
  const twin = site.legs.some((l) => l !== leg && l.name === leg.name && l.dir[0] * leg.dir[0] + l.dir[1] * leg.dir[1] > 0.85)
  return { name: leg.name, side: twin && leg.flow ? `${sideName(leg)}, ${bound(leg, leg.flow)}` : sideName(leg) }
}

const PLURAL: Record<StripKind, [string, string]> = {
  drive: ['travel lane', 'travel lanes'],
  turn: ['turn lane', 'turn lanes'],
  parking: ['parking lane', 'parking lanes'],
  bike: ['bike lane', 'bike lanes'],
  bus: ['bus lane', 'bus lanes'],
  buffer: ['buffer', 'buffers'],
  median: ['median', 'medians'],
  walk: ['wider sidewalk', 'wider sidewalks'],
  rail: ['light rail', 'light rail'],
}
/** "2 travel lanes, parking on both sides" */
export function describe(strips: Strip[]) {
  const n = (k: StripKind) => strips.filter((s) => s.k === k).length
  const out: string[] = []
  for (const k of ['drive', 'turn', 'bus', 'bike', 'median'] as StripKind[]) if (n(k)) out.push(`${n(k)} ${PLURAL[k][n(k) > 1 ? 1 : 0]}`)
  if (n('rail')) out.push('light rail tracks')
  if (n('parking')) out.push(n('parking') > 1 ? 'parking on both sides' : 'parking on one side')
  if (n('walk')) out.push(n('walk') > 1 ? 'wider sidewalks' : 'a wider sidewalk')
  return out.join(', ')
}

export const ft = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1))
