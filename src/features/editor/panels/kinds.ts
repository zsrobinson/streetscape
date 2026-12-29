import type { Strip, StripKind } from '@/lib/types'
import { kind } from '@/lib/lanes'
import { C } from '../canvas/palette'

const hatch = `repeating-linear-gradient(135deg, transparent 0 4px, rgb(255 255 255 / .8) 4px 5.500px), ${C.asphalt}`
export const FILL: Record<StripKind, string> = {
  drive: C.asphalt,
  turn: C.asphalt,
  parking: '#7d8884',
  bike: C.bike,
  bus: C.bus,
  buffer: hatch,
  median: C.planted,
  walk: '#cfd8cc',
  rail: `repeating-linear-gradient(90deg, #6d655c 0 3px, #a49a8d 3px 5px)`,
}
export const dark = (k: StripKind) => k === 'median' || k === 'walk'

export const kindLabel = (s: Pick<Strip, 'k' | 'd'>) => (s.k === 'drive' && s.d === 'both' ? 'Shared travel lane' : s.k === 'bike' && s.d === 'both' ? 'Two-way bike lane' : kind(s.k).label)
