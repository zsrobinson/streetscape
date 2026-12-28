import type { SiteRow } from '@/lib/data'
import { feet } from '@/lib/search'

/** Six different kinds of corner, chosen by looking at their photos. Written out here so they work before the index arrives. */
export interface Start {
  slug: string
  name: string
  hood: string
  /** what kind of place it is */
  kind: string
  lon: number
  lat: number
}

export const STARTS: Start[] = [
  { slug: 'north-ave-charles-st', name: 'North Ave & Charles St', hood: 'Charles North', kind: 'Wide avenue with a bus lane', lon: -76.61655, lat: 39.311101 },
  { slug: 'eutaw-pl-laurens-st', name: 'Eutaw Pl & Laurens St', hood: 'Madison Park', kind: 'Boulevard with a park', lon: -76.630853, lat: 39.307816 },
  { slug: 'hudson-st-potomac-st', name: 'Hudson St & Potomac St', hood: 'Canton', kind: 'Rowhouse corner', lon: -76.574119, lat: 39.28227 },
  { slug: 'belair-rd-white-ave', name: 'Belair Rd & White Ave', hood: 'Glenham-Belhar', kind: 'Main road crossed at a slant', lon: -76.54382, lat: 39.343577 },
  { slug: 'light-st-pratt-st-2', name: 'Light St & Pratt St', hood: 'Inner Harbor', kind: 'Downtown, by the harbor', lon: -76.611986, lat: 39.286473 },
  { slug: 'loch-raven-blvd-the-alameda', name: 'Loch Raven Blvd & The Alameda', hood: 'Ednor Gardens-Lakeside', kind: 'Two boulevards at an angle', lon: -76.595603, lat: 39.334003 },
]

/** The slug to open: slugs can change when the city's data is rebuilt, the ground does not. */
export function settle(s: Start, rows: SiteRow[] | null): string {
  if (!rows || rows.some((r) => r.slug === s.slug)) return s.slug
  const near = rows.map((r) => ({ r, d: feet(r, s) })).filter((x) => x.d < 250).sort((a, b) => a.d - b.d)[0]
  return near?.r.slug ?? s.slug
}
