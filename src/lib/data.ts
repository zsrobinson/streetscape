import type { Site } from './types'

/** One intersection as listed in the city-wide index. */
export interface SiteRow {
  slug: string
  /** "Belair Rd & White Ave", busiest street first */
  name: string
  hood: string | null
  lon: number
  lat: number
  /** how many streets leave it */
  legs: number
  control: 'signal' | 'stop' | null
  /** vehicles a day on its busiest counted street, 0 when nobody has counted */
  traffic: number
}

type RawIndex = { hoods: string[]; sites: [string, string, number, number, number, number, 0 | 1 | 2, number][] }

let index: Promise<SiteRow[]> | null = null
/** Every intersection in the city (about 9,000 rows, fetched once). */
export function loadIndex(): Promise<SiteRow[]> {
  index ??= fetch('/data/index.json')
    .then((r) => {
      if (!r.ok) throw new Error(`index ${r.status}`)
      return r.json() as Promise<RawIndex>
    })
    .then((d) =>
      d.sites.map(([slug, name, h, lon, lat, legs, c, traffic]) => ({
        slug, name, hood: h < 0 ? null : d.hoods[h], lon, lat, legs, control: c === 2 ? 'signal' as const : c === 1 ? 'stop' as const : null, traffic,
      })),
    )
    .catch((e) => {
      index = null
      throw e
    })
  return index
}

const sites = new Map<string, Promise<Site>>()
export function loadSite(slug: string): Promise<Site> {
  let p = sites.get(slug)
  if (!p) {
    p = fetch(`/data/s/${slug}.json`).then((r) => {
      // a static host may answer an unknown path with the app's own page
      if (!r.ok || !r.headers.get('content-type')?.includes('json')) throw new Error('not found')
      return r.json() as Promise<Site>
    })
    p.catch(() => sites.delete(slug))
    sites.set(slug, p)
  }
  return p
}

const words = (slug: string) => slug.toLowerCase().split('-').sort().join('-')

/** An address that matches nothing: the same streets in another order, or else the closest intersections by name. */
export async function lookAgain(slug: string): Promise<{ moved?: string; near: SiteRow[] }> {
  const rows = await loadIndex()
  const key = words(slug)
  const moved = rows.find((r) => words(r.slug) === key)
  if (moved) return { moved: moved.slug, near: [] }
  const { buildEngine, search } = await import('./search')
  return { near: search(buildEngine(rows), slug.replace(/-/g, ' '), 3).hits.map((h) => h.row) }
}
