/**
 * Finds intersections the way people type them: "charles and north", "greenmount 33rd", "mlk and pratt", "fells point".
 * Pure logic with no imports, so it can be tested with plain Node.
 */

export interface SearchRow {
  slug: string
  name: string
  hood: string | null
  lon: number
  lat: number
  legs: number
  control: 'signal' | 'stop' | null
  traffic: number
}

/** A piece of the row's name or neighbourhood that the query matched, as [start, end) offsets. */
export type Span = [number, number]

export interface Hit<R extends SearchRow = SearchRow> {
  row: R
  score: number
  name: Span[]
  hood: Span[]
}

export interface Results<R extends SearchRow = SearchRow> {
  /** the best answers, best first. Halves of one divided crossing are folded into one row. */
  hits: Hit<R>[]
  /** looser matches that come after them */
  others: Hit<R>[]
  /** how many intersections the best answers stand for, before `limit` cut them */
  total: number
  /** set when every best answer is on one street or in one neighbourhood */
  about: { kind: 'street' | 'hood'; label: string } | null
  /** set when both streets were understood but never cross: their names, tidied */
  apart: [string, string] | null
}

interface Street {
  label: string
  dir: string | null
  core: string[]
  joined: string
  suffix: string | null
}

export interface Engine<R extends SearchRow = SearchRow> {
  rows: R[]
  streets: Street[]
  hoods: { label: string; core: string[]; joined: string }[]
  /** per row: ids into streets, then the id into hoods or -1 */
  on: number[][]
  hoodOf: number[]
  busy: number[]
}

const DIRS: Record<string, string> = {
  n: 'n', north: 'n', no: 'n', s: 's', south: 's', so: 's', e: 'e', east: 'e', w: 'w', west: 'w',
}

const SUFFIXES: Record<string, string> = {
  street: 'st', st: 'st', str: 'st', avenue: 'ave', ave: 'ave', av: 'ave', aven: 'ave', road: 'rd', rd: 'rd', drive: 'dr', dr: 'dr',
  lane: 'ln', ln: 'ln', place: 'pl', pl: 'pl', court: 'ct', ct: 'ct', way: 'way', terrace: 'ter', ter: 'ter', terr: 'ter',
  parkway: 'pkwy', pkwy: 'pkwy', pky: 'pkwy', boulevard: 'blvd', blvd: 'blvd', circle: 'cir', cir: 'cir', alley: 'aly', aly: 'aly',
  highway: 'hwy', hwy: 'hwy', square: 'sq', sq: 'sq', walk: 'walk', pike: 'pike',
}

const WORDS: Record<string, string[]> = {
  mlk: ['martin', 'luther', 'king'], mt: ['mount'], ft: ['fort'], saint: ['saint'], hts: ['heights'], jr: [], junior: [], sr: [],
}

const ONES = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth']
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, twentieth: 20, thirtieth: 30, fortieth: 40 }

/** Lower case words, without accents or apostrophes. */
const words = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘`.]/g, '').split(/[^a-z0-9]+/).filter(Boolean)

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

/** Spelled-out numbers become "33rd", abbreviations become whole words. A leading "st" is a saint. */
function canon(raw: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i]
    const one = ONES.indexOf(w)
    if (one > 0) out.push(ordinal(one))
    else if (TENS[w]) {
      const next = w.endsWith('y') ? ONES.indexOf(raw[i + 1] ?? '-') : -1
      if (next > 0 && next < 10) i++
      out.push(ordinal(TENS[w] + (next > 0 && next < 10 ? next : 0)))
    } else if (WORDS[w]) out.push(...WORDS[w])
    else if (/^\d+(st|nd|rd|th)$/.test(w)) out.push(ordinal(parseInt(w)))
    else out.push(w)
  }
  if (out.length > 1 && out[0] === 'st') out[0] = 'saint'
  if ((out[0] === 'dr' || out[0] === 'doctor') && out[1] === 'martin') out.shift()
  return out
}

function parseStreet(label: string): Street {
  let t = canon(words(label))
  let dir: string | null = null
  let suffix: string | null = null
  if (t.length > 1 && t[0].length === 1 && DIRS[t[0]]) {
    dir = DIRS[t[0]]
    t = canon(t.slice(1))
  }
  if (t.length > 1 && t[0] === 'the') t = t.slice(1)
  if (t.length > 1 && SUFFIXES[t[t.length - 1]]) {
    suffix = SUFFIXES[t[t.length - 1]]
    t = t.slice(0, -1)
  }
  return { label, dir, core: t, joined: t.join(''), suffix }
}

/** "N Charles St" and "S Charles St" are one street to most people. */
const plain = (label: string) => label.replace(/^[NSEW] (?=.)/, '')

export function buildEngine<R extends SearchRow>(rows: R[]): Engine<R> {
  const streets: Street[] = []
  const hoods: Engine['hoods'] = []
  const sid = new Map<string, number>()
  const hid = new Map<string, number>()
  const on: number[][] = []
  const hoodOf: number[] = []
  for (const r of rows) {
    on.push(
      r.name.split(' & ').map((label) => {
        let id = sid.get(label)
        if (id == null) {
          id = streets.push(parseStreet(label)) - 1
          sid.set(label, id)
        }
        return id
      }),
    )
    if (!r.hood) hoodOf.push(-1)
    else {
      let id = hid.get(r.hood)
      if (id == null) {
        const core = canon(words(r.hood))
        id = hoods.push({ label: r.hood, core, joined: core.join('') }) - 1
        hid.set(r.hood, id)
      }
      hoodOf.push(id)
    }
  }
  return { rows, streets, hoods, on, hoodOf, busy: rows.map(busyness) }
}

/** Driveways, ramps and yards that the source lists as streets. Real, but rarely what somebody is looking for. */
const MINOR = /\b(?:mta|yard|svc|station|hospital|school|entrance|dwy|terminal|university|univ|center|elementary|materials|manor)\b|\d$/i

/** 0 to about 6. Traffic counts lead; a signal says "busy" where nobody has counted. */
export function busyness(r: SearchRow) {
  const minor = r.name.split(' & ').some((s) => MINOR.test(s))
  return (minor ? -2 : 0) + Math.log10(Math.max(r.traffic, 200)) + (r.control === 'signal' ? 0.45 : r.control === 'stop' ? 0.1 : 0) + Math.min(r.legs, 6) * 0.02
}

/** True when a and b differ by one letter added, dropped, changed or swapped with its neighbour. */
export function oneOff(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

type Fit = 0 | 1 | 2 | 3 // nothing, one letter off, starts with, same
/** How well one typed word fits one word of a name. */
function fit(q: string, w: string): Fit {
  if (q === w) return 3
  if (/^\d/.test(q)) {
    if (!/^\d/.test(w)) return 0
    return /^\d+$/.test(q) && parseInt(w) === +q ? 3 : w.startsWith(q) ? 2 : 0
  }
  if (w.startsWith(q)) return 2
  if (/^\d/.test(w)) return 0
  if (q.length >= 4 && w.length >= 4 && oneOff(q, w)) return 1
  // a slip in a word that is still being typed
  if (q.length >= 5 && w.length > q.length && [q.length - 1, q.length, q.length + 1].some((n) => oneOff(q, w.slice(0, n)))) return 1
  return 0
}

/** 0 to 100 for typed words against the words of a name. */
function scoreCore(q: string[], core: string[], joined: string): number {
  let best = 0
  for (let at = 0; at + q.length <= core.length; at++) {
    let low = 3
    for (let i = 0; i < q.length && low; i++) low = Math.min(low, fit(q[i], core[at + i]))
    if (!low) continue
    const whole = q.length === core.length
    const s = low === 3 ? (whole ? 100 : 87) : low === 2 ? (whole ? 80 : 76) : whole ? 66 : 58
    best = Math.max(best, at ? s - 24 : s)
  }
  if (best >= 80) return best
  // "bel air" for Belair, "coldspring" for Cold Spring
  const j = q.join('')
  if (j.length >= 4 && !/^\d/.test(j)) {
    if (j === joined) best = Math.max(best, 97)
    else if (joined.startsWith(j)) best = Math.max(best, 74)
    else if (j.length >= 5 && oneOff(j, joined)) best = Math.max(best, 62)
    else if (joined.includes(j)) best = Math.max(best, 40)
  } else if (j.length === 3 && !/^\d/.test(j) && joined.includes(j)) best = Math.max(best, 34)
  return best
}

/** A typed street, read every sensible way: "north" may be a direction or North Ave, "st" a street or a saint. */
function readings(phrase: string[]) {
  const out: { dir: string | null; core: string[]; suffix: string | null; guess?: boolean }[] = []
  const add = (dir: string | null, rest: string[]) => {
    let core = canon(rest)
    if (core.length > 1 && core[0] === 'the') core = core.slice(1)
    if (!core.length) return
    out.push({ dir, core, suffix: null })
    const last = SUFFIXES[core[core.length - 1]]
    if (last && core.length > 1) out.push({ dir, core: core.slice(0, -1), suffix: last })
    // "25th s", on the way to "25th st"
    else if (core.length > 1 && Object.keys(SUFFIXES).some((k) => k.startsWith(core[core.length - 1]))) out.push({ dir, core: core.slice(0, -1), suffix: null, guess: true })
  }
  add(null, phrase)
  if (phrase.length > 1 && DIRS[phrase[0]]) add(DIRS[phrase[0]], phrase.slice(1))
  return out
}

function scoreStreet(reads: ReturnType<typeof readings>, s: Street) {
  let best = 0
  for (const r of reads) {
    let v = scoreCore(r.core, s.core, s.joined)
    if (!v) continue
    if (r.guess) v -= 25
    if (r.dir) v += r.dir === s.dir ? 4 : s.dir ? -9 : -5
    if (r.suffix) v += r.suffix === s.suffix ? 4 : s.suffix?.startsWith(r.suffix) ? 0 : -16
    best = Math.max(best, v)
  }
  return best
}

const SEPARATOR = /\s*(?:&|\/|\\|\+|@|,|;|\band\b|\bat\b|\bnear\b|\bby\b|\bmeets\b|\bcrossing\b)\s*/i
const NOISE = /\b(?:corner of|intersection of|the corner of|between|baltimore|md)\b/gi

interface Scored {
  street: Float32Array
  hood: Float32Array
  /** the best street score this phrase reached anywhere */
  top: number
}

type Via = 'street' | 'hood' | 'pair' | 'street in hood'
const FLOOR = 30

export function search<R extends SearchRow>(engine: Engine<R>, query: string, limit = 40): Results<R> {
  const none: Results<R> = { hits: [], others: [], total: 0, about: null, apart: null }
  const { rows, streets, hoods, on, hoodOf, busy } = engine

  const quiet = query.replace(NOISE, ' ').trim()
  let parts = (quiet || query).split(SEPARATOR).map(words).filter((p) => p.length)
  if (!parts.length) return none
  const typedSplit = parts.length > 1
  if (parts.length > 2) parts = parts.slice(0, 2)
  // still typing the "and" in "charles and north"
  const flat = parts.flat()
  if (!typedSplit && flat.length > 1 && flat[flat.length - 1] === 'an') parts = [flat.slice(0, -1)]

  const memo = new Map<string, Scored>()
  const score = (phrase: string[]): Scored => {
    const key = phrase.join(' ')
    let s = memo.get(key)
    if (s) return s
    const reads = readings(phrase)
    const whole = canon(phrase)
    s = { street: Float32Array.from(streets, (x) => scoreStreet(reads, x)), hood: Float32Array.from(hoods, (x) => scoreCore(whole, x.core, x.joined)), top: 0 }
    for (const v of s.street) if (v > s.top) s.top = v
    memo.set(key, s)
    return s
  }

  // every way to read the query: one place, or two that meet
  const one = parts.length === 1 ? parts[0] : null
  const pairs: [string[], string[]][] = one
    ? one.slice(1).map((_, i) => [one.slice(0, i + 1), one.slice(i + 1)])
    : [[parts[0], parts[1]]]
  const single = one && score(one)
  // "hampden" is a neighbourhood with a small street in it; "st paul" is a long street with a small neighbourhood
  let onStreet = 0
  const inHood = new Map<number, number>()
  if (single)
    for (let i = 0; i < rows.length; i++) {
      if (on[i].some((s) => single.street[s] === 100)) onStreet++
      if (hoodOf[i] >= 0) inHood.set(hoodOf[i], (inHood.get(hoodOf[i]) ?? 0) + 1)
    }
  const hoodScore = (h: number) => {
    const v = single ? single.hood[h] : 0
    return v < 97 ? v - 3 : v === 100 && inHood.get(h)! > onStreet ? 112 : onStreet ? 85 : 100
  }
  const scoredPairs = pairs.map(([a, b]) => [score(a), score(b)] as const)

  const found: { i: number; score: number; via: Via; street: number; both: boolean }[] = []
  for (let i = 0; i < rows.length; i++) {
    const h = hoodOf[i]
    let best = 0
    let via: Via = 'pair'
    let both = false
    let street = -1
    if (single) {
      for (const s of on[i])
        if (single.street[s] > best) {
          best = single.street[s]
          via = 'street'
          street = s
        }
      if (h >= 0 && single.hood[h] && hoodScore(h) >= best) {
        best = hoodScore(h)
        via = 'hood'
      }
    }
    for (const [a, b] of scoredPairs) {
      let p = 0
      let how: Via = 'pair'
      const ids = on[i]
      for (let x = 0; x < ids.length; x++)
        for (let y = 0; y < ids.length; y++) {
          const [u, v] = [a.street[ids[x]], b.street[ids[y]]]
          if (x !== y && u && v) p = Math.max(p, Math.min(u, v) * 0.7 + Math.max(u, v) * 0.3 + (typedSplit || (u >= 97 && v >= 97) ? 5 : 0))
        }
      if (h >= 0)
        for (const s of ids) {
          // "broadway fells point"
          const q = Math.max(Math.min(a.street[s], b.hood[h]), Math.min(b.street[s], a.hood[h]))
          if (q >= 70 && q - 6 > p) {
            p = q - 6
            how = 'street in hood'
          }
        }
      // "charles north" is a neighbourhood and also a corner in it: list the corner first
      if (how === 'pair' && p >= 100) both = true
      if (p > best) {
        best = p
        via = how
      }
    }
    if (best >= FLOOR) found.push({ i, score: best, via, street, both })
  }

  if (!found.length) {
    const [a, b] = scoredPairs.reduce((m, p) => (Math.min(p[0].top, p[1].top) > Math.min(m[0].top, m[1].top) ? p : m), scoredPairs[0] ?? [{ top: 0 }, { top: 0 }])
    if (Math.min(a.top, b.top) < 58) return none
    const name = (s: Scored) => plain(streets[s.street.indexOf(s.top)].label)
    return { ...none, apart: [name(a), name(b)] }
  }

  const top = found.reduce((m, f) => Math.max(m, f.score), 0)
  // within a tier the busier crossing comes first; a slightly better name match should not outrank Pratt St with an alley
  const tier = (s: number) => (top - s < 10 ? 0 : Math.ceil((top - s - 9.99) / 12))
  const kept = found.filter((f) => top - f.score <= 36)
  kept.sort((a, b) => tier(a.score) - tier(b.score) || +b.both - +a.both || busy[b.i] - busy[a.i] || a.i - b.i)

  // the two halves of a divided road share a name; show the main one
  const seen = new Map<string, number[]>()
  const folded = kept.filter(({ i }) => {
    const same = seen.get(rows[i].name) ?? []
    if (same.some((j) => feet(rows[i], rows[j]) < 900)) return false
    seen.set(rows[i].name, [...same, i])
    return true
  })

  const typed = canon(flat)
  const asHit = (f: (typeof found)[number]): Hit<R> => {
    const r = rows[f.i]
    return { row: r, score: f.score, name: spans(r.name, typed, flat), hood: r.hood && f.via.includes('hood') ? spans(r.hood, typed, flat) : [] }
  }
  const best = folded.filter((f) => tier(f.score) === 0)

  let about: Results['about'] = null
  if (best.every((f) => f.via === 'street')) {
    const cores = new Set(best.map((f) => streets[f.street].joined + streets[f.street].suffix))
    if (cores.size === 1) about = { kind: 'street', label: plain(streets[best[0].street].label) }
  } else if (best.every((f) => f.via === 'hood')) {
    const ids = new Set(best.map((f) => hoodOf[f.i]))
    if (ids.size === 1) about = { kind: 'hood', label: rows[best[0].i].hood! }
  }
  // no need to mark "Fells Point" on every line of a list that is all Fells Point
  if (about?.kind === 'hood') for (const f of best) f.via = 'street'
  return {
    hits: best.slice(0, limit).map(asHit),
    others: folded.filter((f) => tier(f.score) > 0).slice(0, Math.max(0, Math.min(8, limit - best.length))).map(asHit),
    total: best.length,
    about,
    apart: null,
  }
}

/** Distance on the ground, good to a foot over a city. */
export function feet(a: { lon: number; lat: number }, b: { lon: number; lat: number }) {
  const y = (a.lat - b.lat) * 364_600
  const x = (a.lon - b.lon) * 364_600 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(x, y)
}

/** Which letters of a name to set in bold. */
function spans(name: string, typed: string[], raw: string[]): Span[] {
  const out: Span[] = []
  const long = raw.join('')
  for (const m of name.matchAll(/[A-Za-z0-9'’]+/g)) {
    const w = m[0].toLowerCase().replace(/['’]/g, '')
    if (SUFFIXES[w] || (w.length === 1 && DIRS[w])) continue
    const c = canon([w])[0] ?? w
    let len = 0
    for (const q of typed) {
      const f = fit(q, c)
      if (f === 3 || f === 1) len = m[0].length
      else if (f === 2) len = Math.max(len, c === w ? Math.min(m[0].length, q.length + (m[0].length - w.length)) : m[0].length)
    }
    if (w.length >= 4 && long.includes(w)) len = m[0].length
    if (len) out.push([m.index, m.index + len])
  }
  return out
}
