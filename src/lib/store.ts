import type { Area, Bump, Crosswalk, Design, Finish, Item, LegState, Pt, Strip, StripKind } from './types.ts'

/*
 * A design lives in its link. Links look like "z1.<data>": the design in a compact shape,
 * deflated and base64url encoded. Links from the first prototype are plain base64 JSON,
 * either a list of items or {items, today, plan}, and still open.
 */
export const EMPTY: Design = { items: [] }
const TAG = 'z1.'

export const isEmpty = (d: Design) => !d.items.length && !Object.keys(d.today ?? {}).length && !Object.keys(d.plan ?? {}).length

// ---------- compact shape ----------

const KIND: Record<StripKind, string> = { drive: 'd', turn: 't', parking: 'p', bike: 'b', bus: 'u', buffer: 'f', median: 'm', walk: 'w', rail: 'r' }
const DIR = { in: 'i', out: 'o', both: 'x' } as const
const ALSO = { left: 'L', right: 'R', both: 'B' } as const
const XW: Record<Crosswalk, string> = { none: 'n', lines: 'l', ladder: 'd' }
const FINISH: Finish[] = ['paint', 'concrete', 'planted']
const back = <K extends string>(m: Record<K, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<string, K>
const KIND_OF = back(KIND)
const DIR_OF = back(DIR)
const XW_OF = back(XW)
const ALSO_OF = back(ALSO)

const r1 = (v: number) => Math.round(v * 10) / 10 || 0

export const packStrips = (s: Strip[]) => s.map((x) => `${KIND[x.k]}${x.d ? DIR[x.d] : ''}${r1(x.w)}${x.isle ? `!${Math.round(x.isle)}` : ''}${x.to ? (x.to === 'left' ? '<' : '>') : ''}${x.also ? ALSO[x.also] : ''}`).join(',')
export function unpackStrips(t: string): Strip[] | undefined {
  const out: Strip[] = []
  for (const part of t.split(',')) {
    const m = part.match(/^([a-z])([iox]?)(\d+(?:\.\d+)?)(?:!(\d+))?([<>]?)([LRB]?)$/)
    if (!m || !KIND_OF[m[1]]) return undefined
    out.push({ k: KIND_OF[m[1]], w: Number(m[3]), ...(m[2] ? { d: DIR_OF[m[2]] } : {}), ...(m[4] ? { isle: Number(m[4]) } : {}), ...(m[5] ? { to: m[5] === '<' ? 'left' : 'right' } : {}), ...(m[6] ? { also: ALSO_OF[m[6]] } : {}) })
  }
  return out
}

type PackedLeg = { s?: string; x?: string; c?: number[]; k?: 1 }
type Packed = { i?: (string | number | number[])[][]; t?: Record<string, PackedLeg>; p?: Record<string, PackedLeg> }

const packLeg = (l: LegState): PackedLeg => ({
  ...(l.strips ? { s: packStrips(l.strips) } : {}),
  ...(l.xw ? { x: XW[l.xw] } : {}),
  ...(l.cross ? { c: l.cross.flat().map(r1) } : {}),
  ...(l.ok ? { k: 1 as const } : {}),
})
const packLegs = (m: Record<number, LegState> | undefined) => {
  const e = Object.entries(m ?? {}).map(([id, l]) => [id, packLeg(l)] as const).filter(([, l]) => Object.keys(l).length)
  return e.length ? Object.fromEntries(e) : undefined
}
const flags = (it: Item) => (it.built ? 1 : 0) + (it.auto ? 2 : 0)

export function pack(d: Design): Packed {
  const i = d.items.map((it) =>
    it.kind === 'bump'
      ? ['b', it.corner, r1(it.dA), r1(it.dB), r1(it.lA), r1(it.lB), r1(it.r), FINISH.indexOf(it.finish), it.color, flags(it)]
      : // each point as the step from the one before, which repeats and so compresses well
        ['a', FINISH.indexOf(it.finish), it.color, flags(it), it.pts.flatMap((p, n) => (n ? [r1(p[0] - it.pts[n - 1][0]), r1(p[1] - it.pts[n - 1][1])] : [r1(p[0]), r1(p[1])]))],
  )
  const t = packLegs(d.today)
  const p = packLegs(d.plan)
  return { ...(i.length ? { i } : {}), ...(t ? { t } : {}), ...(p ? { p } : {}) }
}

const num = (v: unknown, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or)

function unpackLegs(m: Packed['t']): Record<number, LegState> | undefined {
  if (!m || typeof m !== 'object') return undefined
  const out: Record<number, LegState> = {}
  for (const [id, l] of Object.entries(m)) {
    if (!/^\d+$/.test(id) || !l) continue
    const strips = typeof l.s === 'string' ? unpackStrips(l.s) : undefined
    const c = Array.isArray(l.c) && l.c.length === 4 ? l.c.map((v) => num(v)) : null
    out[Number(id)] = {
      ...(strips ? { strips } : {}),
      ...(l.x && XW_OF[l.x] ? { xw: XW_OF[l.x] } : {}),
      ...(c ? { cross: [[c[0], c[1]], [c[2], c[3]]] as [Pt, Pt] } : {}),
      ...(l.k ? { ok: true } : {}),
    }
  }
  return Object.keys(out).length ? out : undefined
}

export function unpack(v: Packed): Design {
  const items: Item[] = []
  for (const [n, row] of (Array.isArray(v.i) ? v.i : []).entries()) {
    const base = (f: unknown, color: unknown, flag: unknown) => ({
      id: `i${n}`, finish: FINISH[num(f)] ?? 'paint', color: num(color), built: !!(num(flag) & 1), ...(num(flag) & 2 ? { auto: true } : {}),
    })
    if (row[0] === 'b') {
      const [, corner, dA, dB, lA, lB, r, f, color, flag] = row
      items.push({ kind: 'bump', corner: num(corner), dA: num(dA), dB: num(dB), lA: num(lA, 24), lB: num(lB, 24), r: num(r, 10), ...base(f, color, flag) } satisfies Bump)
    } else if (row[0] === 'a' && Array.isArray(row[4])) {
      const pts: Pt[] = []
      for (let i = 0; i + 1 < row[4].length; i += 2) {
        const prev = pts[pts.length - 1] ?? [0, 0]
        pts.push([r1(prev[0] + num(row[4][i])), r1(prev[1] + num(row[4][i + 1]))])
      }
      if (pts.length >= 3) items.push({ kind: 'area', pts, ...base(row[1], row[2], row[3]) } satisfies Area)
    }
  }
  const today = unpackLegs(v.t)
  const plan = unpackLegs(v.p)
  return { items, ...(today ? { today } : {}), ...(plan ? { plan } : {}) }
}

// ---------- link text ----------

const toB64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function pipe(bytes: Uint8Array, via: CompressionStream | DecompressionStream) {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(via as ReadableWritablePair<Uint8Array, Uint8Array>)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function encode(d: Design): Promise<string> {
  if (isEmpty(d)) return ''
  const bytes = new TextEncoder().encode(JSON.stringify(pack(d)))
  // browsers from before 2023 cannot deflate; the old, longer links still work everywhere
  if (typeof CompressionStream === 'undefined') return toB64(new TextEncoder().encode(JSON.stringify(d)))
  return TAG + toB64(await pipe(bytes, new CompressionStream('deflate-raw')))
}

/** Null when the text is not a design at all. */
export async function decode(s: string): Promise<Design | null> {
  if (!s) return EMPTY
  try {
    if (s.startsWith(TAG)) return unpack(JSON.parse(new TextDecoder().decode(await pipe(fromB64(s.slice(TAG.length)), new DecompressionStream('deflate-raw')))))
    const v = JSON.parse(new TextDecoder().decode(fromB64(s)))
    if (Array.isArray(v)) return { items: v }
    return v && Array.isArray(v.items) ? (v as Design) : null
  } catch {
    return null
  }
}

/** Drop anything that does not belong to this site: links can be old, or edited by hand. */
export function tidy(d: Design, site: { legs: { id: number }[]; corners: { ok: boolean }[] }): Design {
  const legs = (m: Design['plan']) => {
    const e = Object.entries(m ?? {}).filter(([id]) => site.legs.some((l) => l.id === Number(id)))
    return e.length ? Object.fromEntries(e) : undefined
  }
  const seen = new Set<number>()
  const items = d.items.filter((it) => {
    if (it.kind === 'area') return Array.isArray(it.pts) && it.pts.length >= 3
    if (it.kind !== 'bump' || !site.corners[it.corner]?.ok || seen.has(it.corner)) return false
    seen.add(it.corner)
    return true
  })
  const today = legs(d.today)
  const plan = legs(d.plan)
  return { items, ...(today ? { today } : {}), ...(plan ? { plan } : {}) }
}

// ---------- the sketch kept on this device ----------

const KEY = 'streetscape:sketch:'
const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k: string, v: string | null) => {
  try {
    if (v == null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* private browsing, or full: the link still holds the design */
  }
}

export function loadSketch(slug: string): Design | null {
  const s = read(KEY + slug)
  if (!s) return null
  try {
    return unpack(JSON.parse(s))
  } catch {
    return null
  }
}
export const saveSketch = (slug: string, d: Design) => write(KEY + slug, isEmpty(d) ? null : JSON.stringify(pack(d)))
export const sameDesign = (a: Design, b: Design) => JSON.stringify(pack(a)) === JSON.stringify(pack(b))

export const recall = (k: string) => read(`streetscape:${k}`)
export const keep = (k: string, v: string) => write(`streetscape:${k}`, v)
