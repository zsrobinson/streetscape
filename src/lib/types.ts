export type Pt = [number, number]

/** How sure the baked data is: 3 = read off the photo and backed by records, 2 = likely, 1 = a guess from the street's width */
export type Sure = 1 | 2 | 3

export interface Leg {
  id: number
  name: string
  speed: number | null
  cls: string | null
  /** where the street's centreline leaves the intersection */
  exit: Pt
  /** a point a little way up the street, where its width was measured */
  at: Pt
  /** unit direction away from the intersection */
  dir: Pt
  width: number
  /** the two curbs, in feet across the street from its centreline: left (negative) and right, looking away */
  lo: number
  hi: number
  /** one-way direction relative to the intersection, or null for two-way */
  flow: 'in' | 'out' | null
  /** the state's traffic count for this street: vehicles on an average day */
  aadt: { n: number; cls: string | null } | null
  /** on a divided street, which side of this roadway faces the median */
  median: 'left' | 'right' | null
  stop: boolean
  /** how far up the street the model goes, feet */
  run: number
  /** the centreline, starting at `exit` */
  line: Pt[]
  /** lanes from the left curb to the right curb, spanning lo..hi */
  strips: Strip[]
  /** read one street at a time from the enlarged photo, not by the automatic reader */
  read?: boolean
  /** two ways of traffic with no line painted between them */
  plain?: true
  /** the centre line is only a short piece at the stop bar, and ends this many feet up the street */
  stub?: number
  /** lines between lanes that nobody has painted, by the strip to their left */
  bare?: number[]
  /** where parking begins along the left and right curb, feet up the street, when paint or planters hold it back from the corner */
  park?: [number, number]
  sure: Sure
  /** what the layout is based on, in plain words */
  why: string[]
  xw: Crosswalk
  xwSure: Sure
  /** where people cross, on the left curb and the right curb */
  cross: [Pt, Pt]
  /** painted lines found in the photo, in feet across the street from its centreline */
  paint: { o: number; k: 'y' | 'w' }[]
}

/** 'walk' is only ever proposed: pavement given back to the sidewalk along the whole block */
export type StripKind = 'drive' | 'turn' | 'parking' | 'bike' | 'bus' | 'buffer' | 'median' | 'walk' | 'rail'
export type Crosswalk = 'none' | 'lines' | 'ladder'

/** One lane-like band of a street. Listed left to right, looking away from the intersection. */
export interface Strip {
  k: StripKind
  w: number
  /** travel direction: toward the intersection, away from it, or both (a centre turn lane) */
  d?: 'in' | 'out' | 'both'
  /** on a median or centre turn lane: feet of raised island beside the crosswalk, where people can wait halfway */
  isle?: number
  /** on a turn lane: which way it turns, when known. Otherwise its place in the street decides. */
  to?: 'left' | 'right'
  /** on a travel or bus lane coming in: its painted arrow goes straight and also turns this way */
  also?: 'left' | 'right' | 'both'
}

export interface LegState {
  strips?: Strip[]
  xw?: Crosswalk
  /** where the crosswalk meets each curb, when moved by hand */
  cross?: [Pt, Pt]
  /** someone looked at today's layout and said it is right */
  ok?: boolean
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
  hood: string | null
  note: string | null
  /** longitude, latitude of the local origin */
  at: [number, number]
  /** web mercator position of the origin, then metres per foot east (x, y) and per foot south (x, y) */
  merc: [number, number, number, number, number, number]
  half: number
  /** pavement of these streets; ring points are not repeated at the end */
  road: Poly[]
  buildings: Pt[][]
  curbs: Pt[][]
  extras: (Poly & { kind: 'driveway' | 'alley' | 'parking' | 'median' | 'road' })[]
  /** clockwise around the intersection */
  legs: Leg[]
  /** corner i lies between leg legA and the next leg clockwise, legB. why === 'median' or 'The curb here has no clear corner.' are not faults */
  corners: Corner[]
  control: 'signal' | 'stop' | null
  stops: { name: string | null; routes: string | null; at: Pt }[]
  /** things already built that the city's curb data is missing */
  seed: Item[]
  /** painted crosswalks on slip lanes and the like, which no street here owns. Drawn, but not editable */
  walks?: { kind: Exclude<Crosswalk, 'none'>; ends: [Pt, Pt]; width: number }[]
}

export type Finish = 'paint' | 'concrete' | 'planted'

interface ItemBase {
  id: string
  finish: Finish
  color: number
  /** true when this already exists on the street and the city data is just out of date */
  built: boolean
  /** placed by a suggestion and not touched since, so the next suggestion may replace it */
  auto?: boolean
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
  /** compass bearing of every street when this was saved, by leg id. Only between reading a design and tidy() */
  arms?: number[]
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
