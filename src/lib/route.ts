import { useSyncExternalStore } from 'react'

/** The app has two places: the city map at "/", and one intersection at "/its-slug". A design lives in the hash. */
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((f) => f())
window.addEventListener('popstate', tell)

// links from the first prototype kept the intersection in the hash
const old = location.hash.match(/^#\/?([a-z0-9-]+)(?:\/(.*))?$/)
if (location.pathname === '/' && old) history.replaceState(null, '', `/${old[1]}${old[2] ? `#${old[2]}` : ''}`)

export const slugNow = () => decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, '')) || null

export function go(slug: string | null, opts: { replace?: boolean; hash?: string } = {}) {
  const url = `/${slug ?? ''}${opts.hash ? `#${opts.hash}` : ''}`
  history[opts.replace ? 'replaceState' : 'pushState'](null, '', url)
  tell()
}

export function useSlug() {
  return useSyncExternalStore((f) => {
    listeners.add(f)
    return () => listeners.delete(f)
  }, slugNow)
}
