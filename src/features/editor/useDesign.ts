import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Design, Site } from '@/lib/types'
import { remember } from '@/lib/recent'
import { EMPTY, decode, encode, isEmpty, loadSketch, sameDesign, saveSketch, tidy } from '@/lib/store'

type Next = Design | ((d: Design) => Design)
/** record: one undo step. live: part of a drag that began with checkpoint(). */
export type SetDesign = (next: Next, how?: 'record' | 'live') => void

export type Opened = 'fresh' | 'restored' | 'link' | 'bad-link'

/** Today's corrections that ship with the site, as a starting design. */
export const seeded = (site: Site): Design => (site.seed.length ? { items: site.seed.map((it, i) => ({ ...it, id: `seed${i}`, built: true })) } : EMPTY)

/**
 * The design of one intersection: undo and redo, the link in the address bar, and a copy on this device.
 */
export function useDesign(site: Site) {
  const base = useMemo(() => seeded(site), [site])
  const [design, setDesign] = useState<Design>(base)
  const [opened, setOpened] = useState<Opened | null>(null)
  const cur = useRef(design)
  const past = useRef<Design[]>([])
  const ahead = useRef<Design[]>([])
  const [depth, setDepth] = useState({ undo: 0, redo: 0 })
  /** the design as it was opened: nothing is saved over an older sketch until something changes */
  const start = useRef<Design | null>(null)
  const written = useRef('')
  const [mine, setMine] = useState<Design | null>(null)

  const show = useCallback((d: Design) => {
    cur.current = d
    setDesign(d)
    setDepth({ undo: past.current.length, redo: ahead.current.length })
  }, [])

  const open = useCallback(
    async (hash: string) => {
      const kept = loadSketch(site.slug)
      const sketch = kept && tidy(kept, site)
      const link = hash ? await decode(hash) : null
      const d = link && !isEmpty(link) ? tidy(link, site) : (sketch ?? base)
      past.current = []
      ahead.current = []
      start.current = d
      written.current = hash
      setMine(link && !isEmpty(link) && sketch && !sameDesign(sketch, d) ? sketch : null)
      setOpened(link && !isEmpty(link) ? 'link' : hash && !link ? 'bad-link' : sketch && !sameDesign(sketch, base) ? 'restored' : 'fresh')
      show(d)
    },
    [site, base, show],
  )

  useEffect(() => {
    void open(location.hash.slice(1))
    const on = () => {
      const h = location.hash.slice(1)
      if (h !== written.current) void open(h)
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [open])

  // keep the address, this device and the recent list up to date, a beat behind the drawing
  useEffect(() => {
    // still the empty drawing from before the saved one was read: writing it would wipe the sketch
    if (!start.current || cur.current !== design) return
    const changed = !sameDesign(design, start.current)
    if (changed) saveSketch(site, sameDesign(design, base) ? EMPTY : design)
    const t = setTimeout(async () => {
      const enc = sameDesign(design, base) ? '' : await encode(design, site)
      if (cur.current !== design) return
      if (enc !== written.current) {
        written.current = enc
        history.replaceState(history.state, '', `${location.pathname}${location.search}${enc ? `#${enc}` : ''}`)
      }
      remember({ slug: site.slug, name: site.name, ...(enc ? { hash: enc } : {}) })
    }, 400)
    return () => clearTimeout(t)
  }, [design, site, base])

  const set = useCallback<SetDesign>(
    (next, how = 'record') => {
      const value = typeof next === 'function' ? next(cur.current) : next
      if (value === cur.current) return
      if (how === 'record') past.current = [...past.current.slice(-149), cur.current]
      ahead.current = []
      show(value)
    },
    [show],
  )
  /** Call once before a drag, so the whole drag is one undo step. */
  const checkpoint = useCallback(() => {
    past.current = [...past.current.slice(-149), cur.current]
  }, [])
  const undo = useCallback(() => {
    let prev = past.current.pop()
    // a drag that ended where it started leaves an empty step behind
    while (prev && sameDesign(prev, cur.current) && past.current.length) prev = past.current.pop()
    if (!prev) return
    ahead.current = [...ahead.current, cur.current]
    show(prev)
  }, [show])
  const redo = useCallback(() => {
    const next = ahead.current.pop()
    if (!next) return
    past.current = [...past.current, cur.current]
    show(next)
  }, [show])

  return { design, set, checkpoint, undo, redo, canUndo: depth.undo > 0, canRedo: depth.redo > 0, opened, mine, base, now: () => cur.current }
}

/** The full address of a design, encoded now rather than a beat later. */
export async function linkTo(site: Site, d: Design) {
  const enc = sameDesign(d, seeded(site)) ? '' : await encode(d, site)
  return `${location.origin}/${site.slug}${enc ? `#${enc}` : ''}`
}
