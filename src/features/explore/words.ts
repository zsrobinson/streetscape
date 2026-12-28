import type { SiteRow } from '@/lib/data'

const round = (n: number) => {
  const step = n >= 10_000 ? 1000 : n >= 1000 ? 100 : 10
  return (Math.round(n / step) * step).toLocaleString('en-US')
}

export const control = (r: SiteRow) => (r.control === 'signal' ? 'Traffic signal' : r.control === 'stop' ? 'Stop sign' : 'No signal or stop sign on record')
export const traffic = (r: SiteRow) => (r.traffic ? `${round(r.traffic)} vehicles a day` : null)

/** "350 ft", "0.4 miles" */
export const distance = (ft: number) => (ft < 1000 ? `${Math.max(10, Math.round(ft / 10) * 10)} ft` : `${(ft / 5280).toFixed(ft < 52_800 ? 1 : 0)} miles`)

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
export function ago(at: number) {
  const m = (Date.now() - at) / 60_000
  if (m < 1) return 'just now'
  if (m < 60) return rtf.format(-Math.round(m), 'minute')
  if (m < 60 * 24) return rtf.format(-Math.round(m / 60), 'hour')
  return rtf.format(-Math.round(m / 1440), 'day')
}
