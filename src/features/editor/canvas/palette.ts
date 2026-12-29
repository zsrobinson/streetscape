import type { Finish } from '@/lib/types'

/** Every colour the drawing uses. Plain hex, set as attributes, so an exported picture needs no stylesheet. */
export const C = {
  paper: '#eef3ec',
  block: '#e4ebe2',
  building: '#d3dcd2',
  buildingEdge: '#c3cfc3',
  driveway: '#dfe5dc',
  alley: '#cfd6cd',
  lot: '#d8dfd5',
  otherRoad: '#aab4ae',
  asphalt: '#59635f',
  parkingBand: '#66706c',
  curb: '#fbfdf9',
  white: '#ffffff',
  yellow: '#f5c84c',
  bike: '#4fa975',
  bus: '#c5665a',
  planted: '#8dc48f',
  plantedDark: '#6fae76',
  concrete: '#dde3da',
  track: '#2f332f',
  concreteEdge: '#f7faf5',
  tactile: '#f0c75e',
  leaf: '#1f7a4d',
  ink: '#1d3529',
} as const

export const PAINTS = ['#e8c98f', '#7fcfa6', '#f0a08b', '#93b8f0', '#f3d469'] as const
export const PAINT_NAMES = ['Sand', 'Mint', 'Coral', 'Sky', 'Sun'] as const
export const FINISHES: { id: Finish; label: string; hint: string }[] = [
  { id: 'paint', label: 'Paint and posts', hint: 'Quick and cheap. Often built in a weekend.' },
  { id: 'concrete', label: 'Concrete', hint: 'Permanent, and raises the curb.' },
  { id: 'planted', label: 'Planted', hint: 'Permanent, with a rain garden that soaks up runoff.' },
]
