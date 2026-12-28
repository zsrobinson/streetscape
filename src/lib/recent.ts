import { useSyncExternalStore } from 'react'

/** Intersections opened on this device, newest first. Nothing leaves the browser. */
export interface Recent {
  slug: string
  name: string
  /** the design's part of the address, without "#", when there is one */
  hash?: string
  /** when it was last open, in epoch milliseconds */
  at: number
}

const KEY = 'streetscape:recent'
const KEEP = 12
const NONE: Recent[] = []

const listeners = new Set<() => void>()
let text: string | null = null
let list = NONE

/** Reads storage, returning the same array while nothing has changed. */
function read(): Recent[] {
  let now: string | null = null
  try {
    now = localStorage.getItem(KEY)
  } catch {
    return list // storage is blocked: keep what this visit has
  }
  if (now === text) return list
  text = now
  try {
    const d: unknown = JSON.parse(now ?? '[]')
    list = Array.isArray(d) ? d.filter((r): r is Recent => typeof r?.slug === 'string' && typeof r.name === 'string' && typeof r.at === 'number') : NONE
  } catch {
    list = NONE
  }
  return list
}

function write(next: Recent[]) {
  const s = JSON.stringify(next)
  try {
    localStorage.setItem(KEY, s)
    text = s
  } catch {
    // storage is full or blocked
  }
  list = next
  listeners.forEach((f) => f())
}

/** Puts an intersection at the top of the list. Call it again whenever its design changes; an empty hash means no design. */
export function remember({ slug, name, hash }: { slug: string; name: string; hash?: string }) {
  const rest = read().filter((r) => r.slug !== slug)
  write([{ slug, name, ...(hash ? { hash: hash.replace(/^#/, '') } : {}), at: Date.now() }, ...rest].slice(0, KEEP))
}

export function useRecent(): Recent[] {
  return useSyncExternalStore((f) => {
    listeners.add(f)
    window.addEventListener('storage', f)
    return () => {
      listeners.delete(f)
      window.removeEventListener('storage', f)
    }
  }, read)
}
