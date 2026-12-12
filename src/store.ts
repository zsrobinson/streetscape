import { useCallback, useEffect, useRef, useState } from 'react'
import type { Design } from './types'

const EMPTY: Design = { items: [] }

function encode(d: Design) {
  const extra = (d.today && Object.keys(d.today).length) || (d.plan && Object.keys(d.plan).length)
  if (!d.items.length && !extra) return ''
  const json = JSON.stringify(extra ? d : d.items)
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decode(s: string): Design {
  if (!s) return EMPTY
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))
    const v = JSON.parse(json)
    if (Array.isArray(v)) return { items: v }
    return v && Array.isArray(v.items) ? (v as Design) : EMPTY
  } catch {
    return EMPTY
  }
}

export function readHash(): { slug: string | null; design: Design } {
  const [slug, data] = location.hash.replace(/^#\/?/, '').split('/')
  return { slug: slug || null, design: decode(data ?? '') }
}

export function writeHash(slug: string, d: Design) {
  const enc = encode(d)
  history.replaceState(null, '', `#${slug}${enc ? '/' + enc : ''}`)
}

/** Design state with undo. `set(next, false)` updates without adding an undo step (mid-drag). */
export function useDesign(slug: string | null, initial: Design) {
  const [design, setDesign] = useState<Design>(initial)
  const cur = useRef<Design>(initial)
  const past = useRef<Design[]>([])
  const [depth, setDepth] = useState(0)

  useEffect(() => {
    if (slug) writeHash(slug, design)
  }, [slug, design])

  const commit = (value: Design) => {
    cur.current = value
    setDesign(value)
    setDepth(past.current.length)
  }

  const set = useCallback((next: Design | ((d: Design) => Design), record = true) => {
    const value = typeof next === 'function' ? next(cur.current) : next
    if (record) past.current = [...past.current.slice(-99), cur.current]
    commit(value)
  }, [])

  /** Call once before a drag so the whole drag is a single undo step. */
  const checkpoint = useCallback(() => {
    past.current = [...past.current.slice(-99), cur.current]
    setDepth(past.current.length)
  }, [])

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (prev) commit(prev)
  }, [])

  const reset = useCallback((d: Design) => {
    past.current = []
    commit(d)
  }, [])

  return { design, set, checkpoint, undo, reset, canUndo: depth > 0 }
}
