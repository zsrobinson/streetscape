import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Map as GLMap, setWorkerUrl, type GeoJSONSource, type LayerSpecification, type MapMouseEvent, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import './map.css'
import type { SiteRow } from '@/lib/data'
import { BLANK, INK, loadBasemap } from './basemap'

setWorkerUrl(workerUrl)

export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Place { lon: number; lat: number }
export interface MapHandle {
  /** Moves so that all of these are in view. */
  show(places: Place[], opts: { maxZoom: number; clear: Insets }): void
  zoom(by: number): void
  home(): void
}

interface Props {
  rows: SiteRow[] | null
  /** when set, these stand out and the rest step back */
  lit: SiteRow[] | null
  /** the one with a ring round it */
  focus: SiteRow | null
  you: Place | null
  insets: Insets
  /** drawn beside the focused dot */
  card: ReactNode
  onHover(row: SiteRow | null): void
  /** a click, a tap, or Enter on the map. `touch` when there was no hover first. */
  onPick(row: SiteRow | null, touch: boolean): void
  onDrag(): void
  onStreets(state: 'ok' | 'failed'): void
  onNoMap(): void
  ref?: Ref<MapHandle>
}

const CITY: [[number, number], [number, number]] = [[-76.7, 39.215], [-76.535, 39.368]]
const KEY = 'streetscape:map'

/** Where the map was left, kept for this visit so that coming back from an intersection lands in the same spot. */
function lastView(): { center: [number, number]; zoom: number } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    return Array.isArray(v?.center) && typeof v.zoom === 'number' ? v : null
  } catch {
    return null
  }
}

/** 0 shows from afar, 1 joins at neighbourhood zoom, 2 only once streets are easy to tell apart. */
const tier = (r: SiteRow) => (r.control === 'signal' ? 0 : r.control === 'stop' || r.traffic >= 8000 ? 1 : 2)
const FROM = [0, 13, 14.1]

const points = (rows: Place[]) => ({
  type: 'FeatureCollection' as const,
  features: rows.map((r) => ({
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [r.lon, r.lat] },
    properties: 'control' in r ? { t: tier(r as SiteRow), c: (r as SiteRow).control ?? 'none' } : {},
  })),
})

const byZoom = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as number
const SIZE = byZoom(10, 1.3, 12, 2.3, 13.5, 3.6, 15, 6, 16.5, 9, 18, 13)
const EDGE = byZoom(12, 0, 13.5, 1, 15, 1.6, 17, 2.5)
const FADE = [byZoom(10, 0.6, 12.5, 0.85, 14, 1), byZoom(FROM[1], 0, FROM[1] + 0.8, 1), byZoom(FROM[2], 0, FROM[2] + 0.8, 1)]

function dots(id: string, t: number): LayerSpecification {
  const open = ['==', ['get', 'c'], 'none']
  return {
    id, type: 'circle', source: 'our-all', minzoom: FROM[t], filter: ['==', ['get', 't'], t],
    paint: {
      'circle-radius': SIZE,
      'circle-color': ['match', ['get', 'c'], 'signal', INK.signal, 'stop', INK.stop, '#ffffff'],
      'circle-stroke-width': EDGE,
      'circle-stroke-color': ['case', open, INK.stop, '#ffffff'],
      'circle-opacity': FADE[t],
      'circle-stroke-opacity': FADE[t],
    },
  } as unknown as LayerSpecification
}

const none = points([])
const OURS: Pick<StyleSpecification, 'sources' | 'layers'> = {
  sources: Object.fromEntries(['our-all', 'our-lit', 'our-focus', 'our-you'].map((id) => [id, { type: 'geojson', data: none }])) as StyleSpecification['sources'],
  layers: [
    dots('our-2', 2),
    dots('our-1', 1),
    dots('our-0', 0),
    { id: 'our-lit', type: 'circle', source: 'our-lit', paint: { 'circle-radius': byZoom(10, 3, 12, 4.5, 14, 6.5, 16.5, 10, 18, 13), 'circle-color': INK.signal, 'circle-stroke-width': byZoom(10, 1, 14, 2), 'circle-stroke-color': '#ffffff' } },
    { id: 'our-halo', type: 'circle', source: 'our-focus', paint: { 'circle-radius': byZoom(10, 12, 14, 16, 18, 26), 'circle-color': INK.signal, 'circle-opacity': 0.22 } },
    { id: 'our-focus', type: 'circle', source: 'our-focus', paint: { 'circle-radius': byZoom(10, 5, 14, 7.5, 16.5, 11, 18, 14), 'circle-color': INK.leaf, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } },
    { id: 'our-you-halo', type: 'circle', source: 'our-you', paint: { 'circle-radius': 18, 'circle-color': '#3b82c4', 'circle-opacity': 0.18 } },
    { id: 'our-you', type: 'circle', source: 'our-you', paint: { 'circle-radius': 6.5, 'circle-color': '#3b82c4', 'circle-stroke-width': 2.5, 'circle-stroke-color': '#ffffff' } },
  ],
}

const feed = (map: GLMap | null, id: string, list: Place[]) => void (map?.getSource(id) as GeoJSONSource | undefined)?.setData(points(list))

/** The centre of the part of the map that nothing covers. */
const middle = (m: GLMap, i: Insets): [number, number] => {
  const { clientWidth: w, clientHeight: h } = m.getContainer()
  return [(i.left + w - i.right) / 2, (i.top + h - i.bottom) / 2]
}
const grow = (i: Insets, by: number): Insets => ({ top: i.top + by, right: i.right + by, bottom: i.bottom + by, left: i.left + by })

/** Mercator in units of the whole world, for finding the dot under a pointer. */
const mx = (lon: number) => (lon + 180) / 360
const my = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)

export default function CityMap({ ref, ...props }: Props) {
  const { rows, lit, focus, you, insets, card } = props
  const box = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<GLMap | null>(null)
  const now = useRef(props)
  useLayoutEffect(() => {
    now.current = props
  })

  useEffect(() => {
    const el = box.current!
    const view = lastView()
    let m: GLMap
    try {
      m = new GLMap({
        container: el,
        style: { ...BLANK, sources: { ...OURS.sources }, layers: [...BLANK.layers, ...OURS.layers] },
        ...(view ?? { bounds: CITY, fitBoundsOptions: { padding: now.current.insets } }),
        minZoom: 9.5,
        maxZoom: 19,
        maxBounds: [[-77.15, 38.95], [-76.1, 39.65]],
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        rollEnabled: false,
        fadeDuration: 150,
        attributionControl: { compact: el.clientWidth < 900 ? true : undefined, customAttribution: 'Photos: State of Maryland' },
      })
    } catch {
      now.current.onNoMap()
      return
    }
    m.touchZoomRotate.disableRotation()
    m.keyboard.disableRotation()
    m.getCanvas().setAttribute('aria-label', 'Map of intersections in Baltimore. Arrow keys move it, plus and minus zoom, Enter picks the intersection nearest the middle.')

    // the streets arrive after the dots, or not at all
    const stop = new AbortController()
    let streets = false
    const giveUp = setTimeout(() => !streets && now.current.onStreets('failed'), 12_000)
    const good = () => {
      if (streets) return
      streets = true
      clearTimeout(giveUp)
      now.current.onStreets('ok')
    }
    loadBasemap(stop.signal)
      .then((base) => {
        m.setStyle(base, {
          diff: false,
          transformStyle: (was, next) => ({
            ...next,
            sources: { ...next.sources, ...Object.fromEntries(Object.entries(was?.sources ?? OURS.sources).filter(([k]) => k.startsWith('our-'))) },
            layers: [...next.layers, ...(was?.layers ?? OURS.layers).filter((l) => l.id.startsWith('our-'))],
          }),
        })
        m.on('sourcedata', (e) => {
          if (e.sourceId === 'openmaptiles' && e.tile) good()
        })
      })
      .catch(() => !stop.signal.aborted && now.current.onStreets('failed'))
    m.on('error', () => {}) // a missing tile is not worth a console full of red

    const nearest = (x: number, y: number, reach: number) => {
      const { rows, lit } = now.current
      if (!rows) return null
      const at = m.unproject([x, y])
      const [px, py] = [mx(at.lng), my(at.lat)]
      const z = m.getZoom()
      const world = 512 * 2 ** z
      const from = (list: SiteRow[], all: boolean) => {
        let best: SiteRow | null = null
        let far = (reach / world) ** 2
        for (const r of list) {
          const dx = mx(r.lon) - px
          if (dx * dx > far) continue
          const dy = my(r.lat) - py
          const d = dx * dx + dy * dy
          if (d < far && (all || z > FROM[tier(r)] + 0.25)) {
            far = d
            best = r
          }
        }
        return best
      }
      return (lit && from(lit, true)) ?? from(rows, false)
    }
    const reach = () => Math.min(22, 9 + Math.max(0, m.getZoom() - 12) * 3)

    let pointer = 'mouse'
    const canvas = m.getCanvasContainer()
    const down = (e: PointerEvent) => void (pointer = e.pointerType)
    canvas.addEventListener('pointerdown', down, true)
    let over: SiteRow | null = null
    const hover = (r: SiteRow | null) => {
      if (r === over) return
      over = r
      m.getCanvas().style.cursor = r ? 'pointer' : ''
      now.current.onHover(r)
    }
    m.on('mousemove', (e: MapMouseEvent) => {
      if (pointer === 'touch' && !matchMedia('(hover: hover)').matches) return
      if (!m.isMoving()) hover(nearest(e.point.x, e.point.y, reach()))
    })
    m.on('mouseout', () => hover(null))
    m.on('movestart', () => hover(null))
    m.on('dragstart', () => now.current.onDrag())
    m.on('click', (e: MapMouseEvent) => {
      const touch = pointer === 'touch'
      now.current.onPick(nearest(e.point.x, e.point.y, touch ? 28 : reach()), touch)
    })
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') now.current.onPick(null, true)
      if (e.key !== 'Enter' || e.target !== m.getCanvas()) return
      if (now.current.focus) return now.current.onPick(now.current.focus, false)
      const c = middle(m, now.current.insets)
      now.current.onPick(nearest(c[0], c[1], 200), true)
    }
    canvas.addEventListener('keydown', key)
    m.on('moveend', () => {
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ center: m.getCenter().toArray(), zoom: m.getZoom() }))
      } catch {
        // storage is blocked
      }
    })
    m.once('load', () => {
      setMap(m)
      // small screens start with the credits folded behind their button
      if (el.clientWidth < 900) el.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show')
    })
    return () => {
      stop.abort()
      clearTimeout(giveUp)
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('keydown', key)
      m.remove()
      setMap(null)
    }
  }, [])

  useEffect(() => feed(map, 'our-all', rows ?? []), [map, rows])
  useEffect(() => feed(map, 'our-focus', focus ? [focus] : []), [map, focus])
  useEffect(() => feed(map, 'our-you', you ? [you] : []), [map, you])
  useEffect(() => {
    feed(map, 'our-lit', lit ?? [])
    for (const t of [0, 1, 2])
      for (const p of ['circle-opacity', 'circle-stroke-opacity'] as const)
        if (map?.getLayer(`our-${t}`)) map.setPaintProperty(`our-${t}`, p, lit ? byZoom(10, t ? 0 : 0.18, 14, t ? 0 : 0.3, 15.5, 0.45) : FADE[t])
  }, [map, lit])

  const { top, right, bottom, left } = insets
  useImperativeHandle(ref, () => ({
    show(places, { maxZoom, clear }) {
      if (!map || !places.length) return
      const lons = places.map((p) => p.lon)
      const lats = places.map((p) => p.lat)
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { maxZoom, padding: grow(clear, 40), duration: 900 })
    },
    zoom: (by) => void map?.easeTo({ zoom: map.getZoom() + by, around: map.unproject(middle(map, now.current.insets)), duration: 250 }),
    home: () => void map?.fitBounds(CITY, { padding: now.current.insets, duration: 900 }),
  }), [map])

  // keep the card beside its dot, inside the free part of the screen
  useLayoutEffect(() => {
    const el = tip.current
    if (!map || !el || !focus) return
    const place = () => {
      const p = map.project([focus.lon, focus.lat])
      const [w, h] = [el.offsetWidth, el.offsetHeight]
      const { clientWidth: W, clientHeight: H } = map.getContainer()
      const gap = 20
      const above = p.y - gap - h > top + 8 || p.y + gap + h > H - bottom - 8
      const x = Math.max(left + 8, Math.min(W - right - 8 - w, p.x - w / 2))
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(above ? p.y - gap - h : p.y + gap)}px)`
      el.style.visibility = p.x < left || p.y < top || p.x > W || p.y > H - bottom ? 'hidden' : 'visible'
    }
    place()
    map.on('move', place)
    return () => void map.off('move', place)
  }, [map, focus, card, top, right, bottom, left])

  return (
    <div className="absolute inset-0 bg-[#e9f4eb]">
      <div ref={box} className="city-map size-full" />
      {focus && card && (
        <div ref={tip} className="pointer-events-none absolute top-0 left-0 z-10 w-62">
          {card}
        </div>
      )}
    </div>
  )
}
