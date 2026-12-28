import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { Backdrop, Design, Pt, Site, View } from '@/lib/types'
import { add, mul } from '@/lib/geom'
import { legView } from '@/lib/lanes'
import { Ground } from '../canvas/Ground'
import { Layer } from '../canvas/Layer'
import { C } from '../canvas/palette'
import { getTile, wanted, type Box } from '../canvas/tiles'
import { at, crossingAt, makeFrame } from '../model/frame'
import { headline, stats, type Stats } from '../model/metrics'

/** The part of the ground worth printing: every crossing and a stretch of each street. */
export function extent(site: Site, ratio: number): Box {
  const pts = site.legs.flatMap((l) => l.cross)
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const r = Math.min(site.half * 0.9, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + 72)
  const [w, h] = ratio >= 1 ? [r * ratio, r] : [r, r / ratio]
  return { x0: cx - w, y0: cy - h, x1: cx + w, y1: cy + h }
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const img = new Image()
    img.onload = () => ok(img)
    img.onerror = () => no(new Error('picture'))
    img.src = src
  })

/** Draw one view of the intersection to a canvas. Falls back to the plan where the photo cannot be reached. */
export async function drawScene(opts: { site: Site; design: Design; view: View; backdrop: Backdrop; box: Box; width: number }): Promise<{ canvas: HTMLCanvasElement; backdrop: Backdrop }> {
  const { site, design, view, box } = opts
  let { backdrop } = opts
  const k = opts.width / (box.x1 - box.x0)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(opts.width)
  canvas.height = Math.round((box.y1 - box.y0) * k)
  const g = canvas.getContext('2d')!
  g.fillStyle = C.paper
  g.fillRect(0, 0, canvas.width, canvas.height)

  if (backdrop === 'photo') {
    const { level, list } = wanted(site, k, box)
    const tiles = await Promise.all(list.map((t) => getTile(site, level, t)))
    if (tiles.filter(Boolean).length < list.length * 0.8) backdrop = 'plan'
    else
      for (const t of tiles) {
        if (!t) continue
        const img = await createImageBitmap(t.blob)
        const [a, b, c, d, e, f] = t.m
        g.setTransform(a * k, b * k, c * k, d * k, (e - box.x0) * k, (f - box.y0) * k)
        g.drawImage(img, -0.002, -0.002, 1.004, 1.004)
        img.close()
      }
    g.setTransform(1, 0, 0, 1, 0, 0)
  }

  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() =>
    root.render(
      <svg xmlns="http://www.w3.org/2000/svg" width={canvas.width} height={canvas.height} viewBox={`${box.x0} ${box.y0} ${box.x1 - box.x0} ${box.y1 - box.y0}`}>
        {backdrop === 'plan' && <Ground site={site} uid="xg" />}
        <Layer uid="x" site={site} design={design} view={view} backdrop={backdrop} />
      </svg>,
    ),
  )
  const text = new XMLSerializer().serializeToString(host.firstElementChild!)
  root.unmount()
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
  try {
    g.drawImage(await loadImage(url), 0, 0, canvas.width, canvas.height)
  } finally {
    URL.revokeObjectURL(url)
  }
  return { canvas, backdrop }
}

const font = (px: number, weight = 400) => `${weight} ${px}px "Geist Variable", ui-sans-serif, system-ui, sans-serif`

function pill(g: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, fill: string, ink: string) {
  g.font = font(px, 600)
  const w = g.measureText(text).width + px * 1.3
  const h = px * 1.75
  g.fillStyle = fill
  g.beginPath()
  g.roundRect(x - w / 2, y - h / 2, w, h, h / 2)
  g.fill()
  g.fillStyle = ink
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, x, y + px * 0.04)
}

/** Street names and crossing distances, set over a finished drawing. */
export function label(canvas: HTMLCanvasElement, site: Site, design: Design, view: View, box: Box, s: Stats, px: number) {
  const g = canvas.getContext('2d')!
  const k = canvas.width / (box.x1 - box.x0)
  const to = (p: Pt): Pt => [(p[0] - box.x0) * k, (p[1] - box.y0) * k]
  const done: string[] = []
  const put: { x: number; y: number; w: number }[] = []
  site.legs.forEach((leg, i) => {
    const f = makeFrame(leg, legView(leg, design, view).cross)
    const c = view === 'existing' ? s.legs[i].now : s.legs[i].next
    const [mx, my] = to(mul(add(f.a, f.b), 0.5))
    const less = view === 'proposed' && s.legs[i].now.longest - c.longest >= 0.5
    pill(g, `${c.parts.length > 1 ? c.parts.map((x) => Math.round(x)).join(' + ') : Math.round(c.longest)} ft`, mx, my, px, less ? '#b9ecca' : C.ink, less ? C.ink : '#fff')
    const twin = site.legs.findIndex((l) => l.name === leg.name && l.dir[0] * leg.dir[0] + l.dir[1] * leg.dir[1] > 0.85)
    if (twin < i) return
    g.font = font(px, 600)
    const w = g.measureText(leg.name).width + px * 1.3
    for (let t = crossingAt(f, 0) + 44; t < f.end + 40; t += 6) {
      const [x, y] = to(at(f, t, (leg.lo + leg.hi) / 2))
      if (x < w / 2 + 8 || x > canvas.width - w / 2 - 8 || y < px * 1.2 || y > canvas.height - px * 1.2) continue
      if (put.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - y) < px * 2)) continue
      pill(g, leg.name, x, y, px, '#ffffff', C.ink)
      put.push({ x, y, w })
      done.push(leg.name)
      break
    }
  })
}

function scale(g: CanvasRenderingContext2D, x: number, y: number, k: number, px: number) {
  const ft = [10, 20, 25, 50, 100].find((f) => f * k > px * 6) ?? 100
  g.strokeStyle = C.ink
  g.lineWidth = px * 0.14
  g.beginPath()
  g.moveTo(x, y - px * 0.5)
  g.lineTo(x, y)
  g.lineTo(x + ft * k, y)
  g.lineTo(x + ft * k, y - px * 0.5)
  g.stroke()
  g.fillStyle = C.ink
  g.font = font(px)
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  g.fillText(`${ft} ft`, x + ft * k + px * 0.6, y)
  // north
  const nx = x + ft * k + px * 5
  g.beginPath()
  g.moveTo(nx, y - px * 1.5)
  g.lineTo(nx + px * 0.55, y)
  g.lineTo(nx, y - px * 0.35)
  g.lineTo(nx - px * 0.55, y)
  g.closePath()
  g.fill()
  g.fillText('North', nx + px * 0.95, y)
}

/** A picture to post or put in a slide: title, drawing, legend, scale, credits. */
export async function poster(site: Site, design: Design, view: View, want: Backdrop, link: string): Promise<Blob> {
  await document.fonts.load(font(20, 600))
  const W = 2000
  const M = 72
  const box = extent(site, 4 / 3)
  const w = W - M * 2
  const { canvas: map, backdrop } = await drawScene({ site, design, view, backdrop: want, box, width: w })
  const s = stats(site, design)
  label(map, site, design, view, box, s, 24)
  const top = 208
  const H = top + map.height + 236
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const g = out.getContext('2d')!
  g.fillStyle = '#fbfdfa'
  g.fillRect(0, 0, W, H)
  g.fillStyle = C.ink
  g.textBaseline = 'alphabetic'
  let size = 64
  do g.font = font(size, 650)
  while (g.measureText(site.name).width > w && (size -= 2) > 30)
  g.fillText(site.name, M, 104)
  g.font = font(32)
  g.fillStyle = '#4f6359'
  const line = view === 'proposed' ? (headline(s) ?? 'A proposal') : 'The street today'
  g.fillText(site.hood ? `${site.hood}, Baltimore. ${line}.` : `Baltimore. ${line}.`, M, 158)
  g.save()
  g.beginPath()
  g.roundRect(M, top, w, map.height, 28)
  g.clip()
  g.drawImage(map, M, top)
  g.restore()

  // only what is actually drawn
  const strips = site.legs.flatMap((l) => legView(l, design, view).strips)
  const has = (k: string) => strips.some((x) => x.k === k)
  const items = design.items.some((it) => view === 'proposed' || it.built)
  const keys: [string, string][] = [
    ...(has('bike') ? [['Bike lane', C.bike] as [string, string]] : []),
    ...(has('bus') ? [['Bus lane', C.bus] as [string, string]] : []),
    ...(has('parking') ? [['Parking', C.parkingBand] as [string, string]] : []),
    ...(has('median') || strips.some((x) => x.isle) ? [['Island', C.planted] as [string, string]] : []),
    ...(has('walk') ? [['Wider sidewalk', C.concrete] as [string, string]] : []),
    ...(items ? [['Bump-out or reclaimed space', '#e8c98f'] as [string, string]] : []),
  ]
  let x = M
  const ky = top + map.height + 62
  g.textAlign = 'left'
  for (const [name, color] of keys) {
    g.fillStyle = color
    g.beginPath()
    g.roundRect(x, ky - 24, 32, 32, 8)
    g.fill()
    g.strokeStyle = 'rgb(29 53 41 / .25)'
    g.lineWidth = 2
    g.stroke()
    g.fillStyle = C.ink
    g.font = font(27)
    g.fillText(name, x + 44, ky + 2)
    x += 44 + g.measureText(name).width + 40
  }
  scale(g, W - M - 470, ky + 2, w / (box.x1 - box.x0), 27)
  g.fillStyle = '#5c7066'
  g.font = font(23)
  g.fillText(link.length < 130 ? link.replace(/^https?:\/\//, '') : `${location.host}/${site.slug}`, M, ky + 78)
  g.fillText(`A sketch made with Streetscape, not an engineering drawing. ${backdrop === 'photo' ? 'Photo: State of Maryland, MD iMAP, 2025. ' : ''}Curbs: City of Baltimore. Map data © OpenStreetMap contributors.`, M, ky + 118)
  return new Promise((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png'))
}
