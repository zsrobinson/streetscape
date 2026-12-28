import type { Pt, Site } from './types'

/**
 * The State of Maryland's three-inch aerial photo (flown 2025), straight from its public tile cache.
 * Tiles are 512 px, in web mercator, on the state's own origin.
 */
const HOST = 'https://mdgeodata.md.gov/imagery/rest/services/ThreeInch/MD_ThreeInchImagery/MapServer/tile'
const TOP = 2445.9849051255187
const ORIGIN = [-20037700, 30241100] as const
const SIZE = 512
export const MAX_LEVEL = 15

export interface Tile {
  key: string
  url: string
  /** SVG matrix that places a 1x1 unit square on the ground, in the site's local feet */
  m: [number, number, number, number, number, number]
}

/** Web mercator metres to local feet and back; exact enough over one intersection. */
export function mercator(site: Pick<Site, 'merc'>) {
  const [x0, y0, a, b, c, d] = site.merc // metres per foot east (a, b) and per foot south (c, d)
  const det = a * d - b * c
  return {
    to: (p: Pt): Pt => [x0 + a * p[0] + c * p[1], y0 + b * p[0] + d * p[1]],
    from: (m: Pt): Pt => {
      const x = m[0] - x0
      const y = m[1] - y0
      return [(d * x - c * y) / det, (a * y - b * x) / det]
    },
    /** metres of mercator per foot on the ground */
    scale: Math.hypot(a, b),
  }
}

/** The level whose pixels best match a screen showing `pxPerFt` device pixels per foot. */
export function levelFor(site: Pick<Site, 'merc'>, pxPerFt: number) {
  const res = mercator(site).scale / pxPerFt
  return Math.max(6, Math.min(MAX_LEVEL, Math.ceil(Math.log2(TOP / res) - 0.35)))
}

/** Tiles covering a box given in local feet. */
export function tilesFor(site: Pick<Site, 'merc'>, level: number, box: { x0: number; y0: number; x1: number; y1: number }): Tile[] {
  const m = mercator(site)
  const step = (TOP / 2 ** level) * SIZE
  const cs = ([[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]] as Pt[]).map(m.to)
  const c0 = Math.floor((Math.min(...cs.map((p) => p[0])) - ORIGIN[0]) / step)
  const c1 = Math.floor((Math.max(...cs.map((p) => p[0])) - ORIGIN[0]) / step)
  const r0 = Math.floor((ORIGIN[1] - Math.max(...cs.map((p) => p[1]))) / step)
  const r1 = Math.floor((ORIGIN[1] - Math.min(...cs.map((p) => p[1]))) / step)
  const out: Tile[] = []
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const x = ORIGIN[0] + c * step
      const y = ORIGIN[1] - r * step
      const o = m.from([x, y])
      const e = m.from([x + step, y])
      const s = m.from([x, y - step])
      out.push({ key: `${level}/${r}/${c}`, url: `${HOST}/${level}/${r}/${c}`, m: [e[0] - o[0], e[1] - o[1], s[0] - o[0], s[1] - o[1], o[0], o[1]] })
    }
  return out
}
