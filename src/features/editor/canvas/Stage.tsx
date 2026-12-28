import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'
import type { Backdrop, Design, Item, OwnPhoto, Pt, Site, View } from '@/lib/types'
import { add, buildBump, curbBetween, dist, mul, pathD, round1 } from '@/lib/geom'
import { legView } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import type { SetDesign } from '../useDesign'
import { crossingAt, crossingReach, lineAt, makeFrame } from '../model/frame'
import { outline } from '../model/items'
import { edges, shown } from '../model/metrics'
import { hit, sameSel, type Sel } from '../model/hit'
import type { Camera, Pad } from './camera'
import { fitCam } from './view'
import { useGestures } from './gestures'
import { Ground } from './Ground'
import { Layer } from './Layer'
import { C } from './palette'
import { Photo } from './Photo'
import { Pin } from './Pin'
import { paintTicks, snapper } from './snap'

export interface Draft {
  pts: Pt[]
  set: (pts: Pt[]) => void
  finish: () => void
}

interface Props {
  site: Site
  design: Design
  set: SetDesign
  checkpoint: () => void
  camera: Camera
  view: View
  backdrop: Backdrop
  compare: boolean
  sel: Sel | null
  onSel: (s: Sel | null) => void
  /** non-null while drawing an area */
  draft: Draft | null
  /** a corner whose bump-out is being considered, shown as an outline */
  ghost: Item | null
  own: OwnPhoto | null
  aligning: boolean
  /** how much of each side the panels cover */
  pad: Pad
  onOwn: (p: Partial<OwnPhoto>) => void
  onTrouble: (bad: boolean) => void
  children?: ReactNode
}

export default function Stage(props: Props) {
  const { site, design, set, checkpoint, camera, view, backdrop, compare, sel, onSel, draft, ghost, own, aligning } = props
  const wrap = useRef<HTMLDivElement>(null)
  const worlds = useRef<(SVGGElement | null)[]>([])
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<Sel | null>(null)
  const [aim, setAim] = useState<Pt | null>(null)

  // the camera moves these groups directly; nothing in React hears about it
  useLayoutEffect(() => {
    const put = () => {
      const { k, tx, ty } = camera.cam
      for (const g of worlds.current) g?.setAttribute('transform', `translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${k.toFixed(5)})`)
    }
    put()
    return camera.onMove(put)
  }, [camera, compare])

  useLayoutEffect(() => {
    const el = wrap.current!
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    const ro = new ResizeObserver(read)
    ro.observe(el)
    read()
    return () => ro.disconnect()
  }, [])

  // frame the intersection until the person moves the view themselves
  const { pad } = props
  const first = useRef(true)
  useLayoutEffect(() => {
    if (!size.w) return
    camera.resize(size, pad, Math.min(size.w, size.h) / (site.half * 2.6))
    if (camera.touched) return
    camera.glide(fitCam(camera, site.legs.map((leg) => makeFrame(leg))), first.current ? 0 : 260)
    first.current = false
  }, [camera, site, size, pad])

  const items = useMemo(() => shown(design, view), [design, view])
  const views = useMemo(() => site.legs.map((leg) => legView(leg, design, view)), [site, design, view])
  const fs = useMemo(() => site.legs.map((leg, i) => makeFrame(leg, views[i].cross)), [site, views])
  const snap = useMemo(() => snapper(site, items, camera), [site, items, camera])
  const find = (p: Pt) => hit(site, items, fs, views.map((v) => v.strips), p)

  const selItem = sel?.t === 'item' ? items.find((it) => it.id === sel.id) : undefined

  const gestures = useGestures({
    camera,
    el: wrap,
    zoomOnDouble: !draft,
    grab: (p) => {
      if (aligning && own) {
        const from = p
        const { x, y } = own
        return { move: (q) => props.onOwn({ x: x + q[0] - from[0], y: y + q[1] - from[1] }), end: () => {} }
      }
      if (draft || compare || selItem?.kind !== 'area') return null
      const under = find(p)
      if (under?.t !== 'item' || under.id !== selItem.id) return null
      const pts = selItem.pts
      let begun = false
      return {
        move: (q) => {
          if (!begun) checkpoint()
          begun = true
          const d: Pt = [q[0] - p[0], q[1] - p[1]]
          set((x) => ({ ...x, items: x.items.map((it) => (it.id === selItem.id ? { ...it, auto: undefined, pts: pts.map((v) => [round1(v[0] + d[0]), round1(v[1] + d[1])] as Pt) } : it)) }), 'live')
        },
        end: () => {},
      }
    },
    onHover: (p) => {
      if (draft) return setAim(p && snap(p))
      const next = p && !compare && !aligning ? find(p) : null
      setHover((h) => (sameSel(h, next) ? h : next))
    },
    onTap: (p, e: PointerEvent) => {
      if (aligning || compare) return
      if (draft) {
        const first = draft.pts[0]
        if (draft.pts.length > 2 && dist(p, first) < (e.pointerType === 'mouse' ? 11 : 20) / camera.cam.k) return draft.finish()
        const q = snap(p, e.pointerType === 'mouse' ? 12 : 20)
        const prev = draft.pts[draft.pts.length - 1]
        if (prev && dist(prev, q) < 0.5) return
        // two taps on the same curb: follow the curb between them
        draft.set([...draft.pts, ...((prev && curbBetween(site.curbs, prev, q)) || []), q])
        return
      }
      onSel(find(p))
    },
  })

  useEffect(() => {
    if (!draft) setAim(null)
    else setHover(null)
  }, [draft])

  const world = (i: number) => (g: SVGGElement | null) => {
    worlds.current[i] = g
  }

  return (
    <div
      ref={wrap}
      data-stage
      className={cn('absolute inset-0 touch-none overflow-hidden select-none', draft ? 'cursor-crosshair' : hover ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing')}
      style={{ background: backdrop === 'photo' ? '#39423d' : C.paper }}
      {...gestures}
      onPointerLeave={() => {
        setHover(null)
        setAim(null)
      }}
    >
      <svg width={size.w} height={size.h} className="block" role="group" aria-label="Map of the intersection">
        <g ref={world(0)}>
          {backdrop === 'photo' ? <Photo site={site} camera={camera} onTrouble={props.onTrouble} /> : <Ground site={site} uid="g" />}
          {own && backdrop === 'photo' && (
            <image
              href={own.url}
              x={-own.w / 2}
              y={-own.w / own.aspect / 2}
              width={own.w}
              height={own.w / own.aspect}
              opacity={own.opacity}
              preserveAspectRatio="none"
              transform={`translate(${own.x} ${own.y}) rotate(${own.rot})`}
              pointerEvents="none"
              style={aligning ? { outline: '2px solid white' } : undefined}
            />
          )}
        </g>
        {compare ? (
          <Wipe width={size.w} height={size.h} camera={camera} stage={wrap}>
            {(side) => (
              <g ref={world(side === 'left' ? 1 : 2)}>
                <Layer uid={side === 'left' ? 'n' : 'p'} site={site} design={design} view={side === 'left' ? 'existing' : 'proposed'} backdrop={backdrop} />
              </g>
            )}
          </Wipe>
        ) : (
          <g ref={world(1)}>
            <g key={view + backdrop} className="animate-in duration-200 fade-in-0">
              <Layer uid={view === 'existing' ? 'n' : 'p'} site={site} design={design} view={view} backdrop={backdrop} />
            </g>
          </g>
        )}
        <g ref={world(3)} pointerEvents="none">
          {!compare && !draft && hover && !sameSel(hover, sel) && <Mark what={hover} items={items} site={site} fs={fs} strips={views.map((v) => v.strips)} />}
          {!compare && !draft && sel && <Mark what={sel} items={items} site={site} fs={fs} strips={views.map((v) => v.strips)} on />}
          {!compare && !draft && sel?.t === 'leg' && backdrop === 'photo' && fs[sel.id] && (
            <path d={paintTicks(fs[sel.id])} fill="none" stroke="#ffe27a" strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          )}
          {ghost?.kind === 'bump' && site.corners[ghost.corner]?.ok && (
            <path d={pathD(buildBump(site.corners[ghost.corner], ghost).poly, true)} fill={C.leaf} fillOpacity={0.35} stroke="#fff" strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          )}
          {draft && draft.pts.length > 0 && (
            <path
              d={pathD(aim ? [...draft.pts, ...(curbBetween(site.curbs, draft.pts[draft.pts.length - 1], aim) || []), aim] : draft.pts, draft.pts.length > 2 && !aim)}
              fill={C.leaf}
              fillOpacity={0.28}
              stroke="#fff"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
      </svg>
      {draft?.pts.map((p, i) => {
        const close = i === 0 && draft.pts.length > 2
        return (
          <Pin key={i} camera={camera} at={p} z={20} inert>
            <span className={cn('rounded-full border-2 shadow', close ? 'size-5 border-white bg-leaf' : 'size-3 border-leaf bg-white')} />
          </Pin>
        )
      })}
      {draft && aim && (
        <Pin camera={camera} at={aim} z={20} inert>
          <span className="size-2.5 rounded-full border-2 border-white bg-leaf/60 shadow" />
        </Pin>
      )}
      {!compare && props.children}
    </div>
  )
}

/** An outline around whatever is under the pointer or selected. */
const Mark = memo(function Mark({ what, items, site, fs, strips, on }: { what: Sel; items: Item[]; site: Site; fs: ReturnType<typeof makeFrame>[]; strips: ReturnType<typeof legView>['strips'][]; on?: boolean }) {
  const ring = (d: string, fill = on ? 0.1 : 0.16) => (
    <>
      <path d={d} fill="#fff" fillOpacity={fill} />
      <path d={d} fill="none" stroke={C.ink} strokeOpacity={0.4} strokeWidth={on ? 5 : 3.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <path d={d} fill="none" stroke={on ? '#a8ecc4' : '#fff'} strokeWidth={on ? 3 : 2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </>
  )
  if (what.t === 'item') {
    const it = items.find((x) => x.id === what.id)
    const o = it && outline(site, it)
    return o ? ring(pathD(o.poly, true), 0) : null
  }
  const f = fs[what.id]
  if (!f) return null
  const reach = crossingReach(f)
  if (what.t === 'walk') {
    const side = (t: number) => [add(f.a, mul(f.out, t)), add(f.b, mul(f.out, t))]
    return ring(pathD([...side(-6), ...side(6).reverse()], true))
  }
  const s = strips[what.id]
  const e = edges(f.leg, s)
  const from = (o: number) => crossingAt(f, o) + reach + 1
  const band = (a: number, b: number) => pathD([...lineAt(f, a, from(a), f.end), ...lineAt(f, b, from(b), f.end).reverse()], true)
  const whole = band(f.leg.lo, f.leg.hi)
  if (what.strip == null || !s[what.strip]) return ring(whole)
  return (
    <>
      {on && <path d={whole} fill="none" stroke="#fff" strokeOpacity={0.8} strokeWidth={1.5} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
      {ring(band(e[what.strip], e[what.strip + 1]))}
    </>
  )
})

/** Today on the left, the proposal on the right, and a line between them to drag. */
function Wipe({ width, height, camera, stage, children }: { width: number; height: number; camera: Camera; stage: RefObject<HTMLDivElement | null>; children: (side: 'left' | 'right') => ReactNode }) {
  const left = useRef<SVGRectElement>(null)
  const right = useRef<SVGRectElement>(null)
  const bar = useRef<SVGGElement>(null)
  const x = useRef<number | null>(null)
  const { pad } = camera
  const lo = pad.l + 24
  const hi = Math.max(lo + 10, width - pad.r - 24)
  const mid = pad.t + (height - pad.t - pad.b) / 2
  const put = (v: number) => {
    const at = Math.max(lo, Math.min(hi, v))
    x.current = at
    left.current?.setAttribute('width', String(at))
    right.current?.setAttribute('x', String(at))
    right.current?.setAttribute('width', String(Math.max(0, width - at)))
    bar.current?.setAttribute('transform', `translate(${at} 0)`)
    bar.current?.setAttribute('aria-valuenow', String(Math.round(((at - lo) / (hi - lo)) * 100)))
  }
  useLayoutEffect(() => {
    put(x.current ?? (lo + hi) / 2)
  })
  return (
    <>
      <clipPath id="wipe-l"><rect ref={left} x={0} y={0} height={height} /></clipPath>
      <clipPath id="wipe-r"><rect ref={right} y={0} height={height} /></clipPath>
      <g clipPath="url(#wipe-l)">{children('left')}</g>
      <g clipPath="url(#wipe-r)">{children('right')}</g>
      <g
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label="Compare today with the proposal"
        aria-valuemin={0}
        aria-valuemax={100}
        className="cursor-ew-resize outline-none [&:focus-visible_circle]:stroke-ring"
        onPointerDown={(e) => {
          e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) put(e.clientX - stage.current!.getBoundingClientRect().left)
        }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0
          if (!by) return
          e.preventDefault()
          e.stopPropagation()
          put((x.current ?? 0) + by)
        }}
      >
        <rect x={-22} width={44} height={height} fill="transparent" />
        <rect x={-1.5} width={3} height={height} fill="#fff" />
        <rect x={-3} width={6} height={height} fill={C.ink} opacity={0.12} />
        <circle cy={mid} r={21} fill="#fff" stroke={C.ink} strokeOpacity={0.12} strokeWidth={1.5} />
        <path d={`M-5 ${mid - 6}l-6 6 6 6M5 ${mid - 6}l6 6-6 6`} fill="none" stroke={C.leaf} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        <g transform={`translate(0 ${pad.t + 18})`} fontSize={13} fontWeight={600} pointerEvents="none">
          <rect x={-72} y={-14} width={60} height={28} rx={14} fill="#fff" />
          <text x={-42} y={4.6} textAnchor="middle" fill={C.ink}>Today</text>
          <rect x={12} y={-14} width={82} height={28} rx={14} fill="#b9ecca" />
          <text x={53} y={4.6} textAnchor="middle" fill={C.ink}>Proposed</text>
        </g>
      </g>
    </>
  )
}
