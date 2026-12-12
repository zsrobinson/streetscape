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
  /** one-way direction relative to the intersection, or null for two-way */
  flow: 'in' | 'out' | null
  /** feet from the left curb to the yellow centre line, read from the photo */
  centre?: number | null
  /** painted lines found in the photo, as offsets across the street from its centreline */
  paint?: { o: number; k: 'y' | 'w' }[]
  /** the state's traffic count for this street: vehicles on an average day */
  aadt?: { n: number; cls: string | null } | null
  /** on a divided street, which side of this roadway faces the median */
  median: 'left' | 'right' | null
  osm: Record<string, string>
  xw: Crosswalk | null
  stop: boolean
  run: number
  line: Pt[]
  /** crossing endpoints read from the photo, when the computed ones are wrong */
  cross?: [Pt, Pt] | null
  /** curated lane layout, when someone has checked it against the photo */
  strips: Strip[] | null
}

export type StripKind = 'drive' | 'turn' | 'parking' | 'bike' | 'bus' | 'buffer' | 'median'
export type Crosswalk = 'none' | 'lines' | 'ladder'

/** One lane-like band of a street. Listed left to right, looking away from the intersection. */
export interface Strip {
  k: StripKind
  w: number
  /** travel direction: toward the intersection, away from it, or both (a centre turn lane) */
  d?: 'in' | 'out' | 'both'
}

export interface LegState {
  strips?: Strip[]
  xw?: Crosswalk
  /** where the crosswalk meets each curb, when moved by hand */
  cross?: [Pt, Pt]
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
  buildings?: Pt[][]
  curbs: Pt[][]
  extras: (Poly & { kind: 'driveway' | 'alley' | 'parking' | 'median' })[]
  legs: Leg[]
  corners: Corner[]
  control: 'signal' | 'stop' | null
  busStops: { name: string | null; routes: string | null; at: Pt }[]
  seed: Item[]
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
  /** corrections to what is on the street today, by leg id */
  today?: Record<number, LegState>
  /** the proposal, by leg id; a leg without an entry stays as it is today */
  plan?: Record<number, LegState>
}

/** A photo the person supplied, laid over the map. Kept in this browser tab only. */
export interface OwnPhoto {
  url: string
  aspect: number
  x: number
  y: number
  /** width on the ground, feet */
  w: number
  rot: number
  opacity: number
}

export type View = 'existing' | 'proposed'
export type Backdrop = 'photo' | 'plan'
