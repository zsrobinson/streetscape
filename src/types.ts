export type Pt = [number, number]

export interface Leg {
  id: number
  name: string
  oneway: string | null
  speed: number | null
  cls: string | null
  exit: Pt
  at: Pt
  dir: Pt
  width: number
  cut: [Pt, Pt]
}

export interface Corner {
  id: number
  legA: number
  legB: number
  ok: boolean
  why?: string | null
  path?: Pt[]
  pi?: Pt
  a?: Pt
  b?: Pt
  angle?: number
  radius?: number
}

export interface Poly {
  outer: Pt[]
  holes: Pt[][]
}

export interface Site {
  slug: string
  name: string
  note: string | null
  half: number
  photo: string
  road: Poly[]
  curbs: Pt[][]
  extras: (Poly & { kind: 'driveway' | 'alley' | 'parking' | 'median' })[]
  legs: Leg[]
  corners: Corner[]
}

export interface SiteRef {
  slug: string
  name: string
  note: string | null
}

export type Finish = 'paint' | 'concrete' | 'planted'

interface ItemBase {
  id: string
  finish: Finish
  color: number
  /** true when this already exists on the street and the city data is just out of date */
  built: boolean
}

export interface Bump extends ItemBase {
  kind: 'bump'
  corner: number
  /** depth into leg A / leg B, feet */
  dA: number
  dB: number
  /** length along leg A / leg B, measured from the existing corner point, feet */
  lA: number
  lB: number
  r: number
}

export interface Area extends ItemBase {
  kind: 'area'
  pts: Pt[]
}

export type Item = Bump | Area

export interface Design {
  items: Item[]
}

export type View = 'existing' | 'proposed'
export type Backdrop = 'photo' | 'plan'
