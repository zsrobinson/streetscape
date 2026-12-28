import type { Site } from '@/lib/types'
import { levelFor, tilesFor, type Tile } from '@/lib/photo'

/** One downloaded piece of the aerial photo, shared by the canvas and the exports. */
export interface Loaded extends Tile {
  level: number
  src: string
  blob: Blob
}

const got = new Map<string, Loaded>()
const busy = new Map<string, Promise<Loaded | null>>()
const failed = new Map<string, number>()

async function pull(url: string) {
  const r = await fetch(url, { mode: 'cors', credentials: 'omit' })
  if (!r.ok) throw new Error(`tile ${r.status}`)
  const blob = await r.blob()
  if (!blob.type.startsWith('image/')) throw new Error('not a picture')
  return blob
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function getTile(site: Pick<Site, 'slug'>, level: number, t: Tile): Promise<Loaded | null> {
  // the same tile lies differently on each site's own grid, so the site is part of the key
  const key = `${site.slug}:${t.key}`
  const have = got.get(key)
  if (have) return Promise.resolve(have)
  // after two tries, leave a tile alone for a while
  if ((failed.get(key) ?? 0) > Date.now()) return Promise.resolve(null)
  let p = busy.get(key)
  if (!p) {
    p = pull(t.url)
      .catch(() => wait(700).then(() => pull(t.url)))
      .then((blob) => {
        const tile: Loaded = { ...t, key, level, src: URL.createObjectURL(blob), blob }
        got.set(key, tile)
        trim(site.slug)
        return tile
      })
      .catch(() => {
        failed.set(key, Date.now() + 20_000)
        return null
      })
      .finally(() => busy.delete(key))
    busy.set(key, p)
  }
  return p
}

export const peekTile = (site: Pick<Site, 'slug'>, t: Tile) => got.get(`${site.slug}:${t.key}`)

/** Forget pictures of other intersections once there are plenty of this one. */
function trim(slug: string) {
  if (got.size < 400) return
  for (const [k, t] of got) {
    if (k.startsWith(`${slug}:`)) continue
    URL.revokeObjectURL(t.src)
    got.delete(k)
  }
}

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
export const wanted = (site: Site, pxPerFt: number, box: Box) => {
  let level = levelFor(site, pxPerFt)
  let list = tilesFor(site, level, box)
  // a very large window on a sharp screen: one level coarser is plenty
  while (list.length > 60 && level > 6) list = tilesFor(site, --level, box)
  return { level, list }
}
