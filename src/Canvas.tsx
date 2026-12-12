import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Area, Backdrop, Bump, Design, Item, LegState, OwnPhoto, Pt, Site, View } from './types'
import { add, buildBump, clamp, closestOnPath, cornerAnchor, curbBetween, dist, dot, mul, pathD, round1, sub, unit, type CrossLine } from './geom'
import Lanes from './Lanes'
import { legView } from './lanes'

export const PAINTS = ['#d9c08e', '#3fa7a0', '#e8735a', '#5b8def', '#f2c94c']
export type Tool = 'select' | 'draw'

export interface Crossing {
  base: number
  existing: number
  proposed: number
}

interface Props {
  site: Site
  design: Design
  set: (next: Design | ((d: Design) => Design), record?: boolean) => void
  checkpoint: () => void
  view: View
  backdrop: Backdrop
  selected: string | null
  onSelect: (id: string | null) => void
  onPickLeg: (id: number, strip: number | null) => void
  onLeg: (id: number, p: LegState, record?: boolean) => void
  strip: number | null
  onAddBump: (corner: number) => void
  tool: Tool
  draft: Pt[]
  setDraft: (pts: Pt[]) => void
  onFinishDraft: () => void
  crossings: Crossing[]
  lines: (CrossLine | null)[]
  own: OwnPhoto | null
  aligning: boolean
  onOwn: (p: Partial<OwnPhoto>) => void
  pad: { t: number; r: number; b: number; l: number }
  narrow: boolean
}

interface Cam {
  k: number
  tx: number
  ty: number
}

function polyD(p: { outer: Pt[]; holes: Pt[][] }) {
  return pathD(p.outer, true) + p.holes.map((h) => pathD(h, true)).join('')
}

/** Posts every 6 ft along an outline, skipping stretches that run along an existing curb. */
function outlinePosts(pts: Pt[], curbs: Pt[][]) {
  const out: Pt[] = []
  let carry = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    const L = dist(a, b)
    let s = carry
    while (s <= L) {
      const p = add(a, mul(sub(b, a), s / (L || 1)))
      if (!curbs.some((c) => closestOnPath(c, p).d < 1.5)) out.push(p)
      s += 6
    }
    carry = s - L
  }
  return out
}

export function itemOutline(site: Site, it: Item): { poly: Pt[]; edge: Pt[]; posts: Pt[] } | null {
  if (it.kind === 'bump') {
    const c = site.corners[it.corner]
    if (!c?.ok) return null
    const s = buildBump(c, it)
    return { poly: s.poly, edge: s.curb, posts: s.posts }
  }
  if (it.pts.length < 3) return null
  return { poly: it.pts, edge: [...it.pts, it.pts[0]], posts: outlinePosts(it.pts, site.curbs) }
}

export default function Canvas(props: Props) {
  const { site, design, set, checkpoint, view, backdrop, selected, onSelect, tool, draft, setDraft, pad } = props
  const wrap = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [cam, setCam] = useState<Cam>({ k: 1, tx: 0, ty: 0 })
  const camRef = useRef(cam)
  camRef.current = cam
  const [hover, setHover] = useState<Pt | null>(null)
  const ownGrab = useRef<Pt | null>(null)

  useLayoutEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // frame the intersection whenever the site or the viewport changes
  const fitKey = `${site.slug}:${size.w}x${size.h}:${pad.t},${pad.r},${pad.b},${pad.l}`
  useLayoutEffect(() => {
    if (!size.w) return
    const w = size.w - pad.l - pad.r
    const h = size.h - pad.t - pad.b
    const k = Math.min(w, h) / clamp(Math.min(w, h) / 3, 190, 280)
    setCam({ k, tx: pad.l + w / 2, ty: pad.t + h / 2 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey])

  const kMin = Math.min(size.w, size.h) / (site.half * 2.4) || 0.5
  const zoomAt = useCallback(
    (sx: number, sy: number, factor: number) => {
      setCam((c) => {
        const k = clamp(c.k * factor, kMin, 40)
        const f = k / c.k
        return { k, tx: sx - (sx - c.tx) * f, ty: sy - (sy - c.ty) * f }
      })
    },
    [kMin],
  )

  useEffect(() => {
    const el = svg.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const toWorld = (e: { clientX: number; clientY: number }): Pt => {
    const r = svg.current!.getBoundingClientRect()
    const c = camRef.current
    return [(e.clientX - r.left - c.tx) / c.k, (e.clientY - r.top - c.ty) / c.k]
  }

  const visible = useMemo(() => design.items.filter((it) => view === 'proposed' || it.built), [design, view])
  const shapes = useMemo(
    () => visible.map((it) => ({ it, o: itemOutline(site, it) })).filter((s) => s.o) as { it: Item; o: NonNullable<ReturnType<typeof itemOutline>> }[],
    [visible, site],
  )

  /** Snap a point to the nearest curb or existing outline within 12 px. */
  const snap = (p: Pt): Pt => {
    const lim = 12 / camRef.current.k
    let best: { pt: Pt; d: number } = { pt: p, d: lim }
    for (const c of site.curbs) {
      const q = closestOnPath(c, p)
      if (q.d < best.d) best = q
    }
    for (const s of shapes) {
      const q = closestOnPath(s.o.edge, p)
      if (q.d < best.d) best = q
    }
    return [round1(best.pt[0]), round1(best.pt[1])]
  }

  // ---- pan, pinch and click ----
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ moved: boolean; x0: number; y0: number; cam0: Cam; d0: number } | null>(null)

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    svg.current!.setPointerCapture(e.pointerId)
    const pts = [...pointers.current.values()]
    const mid = pts.length === 2 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0]
    gesture.current = {
      moved: pts.length > 1 || (gesture.current?.moved ?? false),
      x0: mid.x,
      y0: mid.y,
      cam0: camRef.current,
      d0: pts.length === 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0,
    }
  }

  const onMove = (e: React.PointerEvent) => {
    if (tool === 'draw' && e.pointerType === 'mouse') setHover(snap(toWorld(e)))
    const g = gesture.current
    if (!g || !pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointers.current.values()]
    const r = svg.current!.getBoundingClientRect()
    if (pts.length === 2) {
      const mx = (pts[0].x + pts[1].x) / 2
      const my = (pts[0].y + pts[1].y) / 2
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const k = clamp((g.cam0.k * d) / (g.d0 || 1), kMin, 40)
      const f = k / g.cam0.k
      const ax = g.x0 - r.left
      const ay = g.y0 - r.top
      setCam({ k, tx: mx - r.left - (ax - g.cam0.tx) * f, ty: my - r.top - (ay - g.cam0.ty) * f })
    } else if (pts.length === 1) {
      const dx = e.clientX - g.x0
      const dy = e.clientY - g.y0
      if (!g.moved && Math.hypot(dx, dy) < 5) return
      g.moved = true
      setCam({ k: g.cam0.k, tx: g.cam0.tx + dx, ty: g.cam0.ty + dy })
    }
  }

  const onUp = (e: React.PointerEvent) => {
    const g = gesture.current
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.delete(e.pointerId)
    if (pointers.current.size > 0) {
      // one finger left after a pinch: carry on as a pan from here
      const p = [...pointers.current.values()][0]
      gesture.current = { moved: true, x0: p.x, y0: p.y, cam0: camRef.current, d0: 0 }
      return
    }
    gesture.current = null
    if (!g || g.moved) return
    const under = document.elementFromPoint(e.clientX, e.clientY) as Element | null
    const hit = under?.closest('[data-hit]') as HTMLElement | null
    if (tool === 'draw') {
      if (hit?.dataset.hit === 'close') return props.onFinishDraft()
      const p = snap(toWorld(e))
      const prev = draft[draft.length - 1]
      // two taps on the same curb: follow the curb between them
      setDraft([...draft, ...((prev && curbBetween(site.curbs, prev, p)) || []), p])
      return
    }
    if (hit?.dataset.hit === 'corner') return props.onAddBump(Number(hit.dataset.id))
    if (hit?.dataset.hit === 'item') return onSelect(hit.dataset.id!)
    if (hit?.dataset.hit === 'leg') {
      const strip = under?.getAttribute('data-strip')
      return props.onPickLeg(Number(hit.dataset.id), strip != null ? Number(strip) : null)
    }
    onSelect(null)
  }

  // ---- handles ----
  const drag = useRef<((p: Pt) => void) | null>(null)
  const handleProps = (apply: (p: Pt) => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation()
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
      checkpoint()
      drag.current = apply
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current && (e.currentTarget as Element).hasPointerCapture(e.pointerId)) drag.current(toWorld(e))
    },
    onPointerUp: () => {
      drag.current = null
    },
  })

  const patch = (id: string, p: Partial<Bump> | Partial<Area>) =>
    set((d) => ({ ...d, items: d.items.map((it) => (it.id === id ? ({ ...it, ...p } as Item) : it)) }), false)

  const sel = shapes.find((s) => s.it.id === selected)?.it
  const px = 1 / cam.k // feet per screen pixel

  const handles: React.ReactNode[] = []
  const H = (key: string, at: Pt, apply: (p: Pt) => void, axis: Pt) => (
      <g key={key} className="handle" transform={`translate(${at[0]} ${at[1]})`} {...handleProps(apply)}>
        <circle r={18 * px} fill="transparent" />
        <circle r={8 * px} className="handle-dot" strokeWidth={2 * px} />
        <path
          d={[1, -1]
            .map((sg) => {
              const tip = mul(axis, sg * 5.2 * px)
              const base = mul(axis, sg * 1.6 * px)
              const side = mul([-axis[1], axis[0]] as Pt, 2.7 * px)
              return pathD([tip, add(base, side), sub(base, side)], true)
            })
            .join('')}
          className="handle-axis"
        />
      </g>
    )
  if (sel?.kind === 'bump' && tool === 'select') {
    const c = site.corners[sel.corner]
    const s = buildBump(c, sel)
    const pi = c.pi!
    const dot1 = (p: Pt, n: Pt) => dot(sub(p, pi), n)
    handles.push(
      H('dA', s.handles.dA, (p) => patch(sel.id, { dA: round1(clamp(Math.round(dot1(p, s.nA) * 2) / 2, 0, s.limits.dMax)) }), s.nA),
      H('dB', s.handles.dB, (p) => patch(sel.id, { dB: round1(clamp(Math.round(dot1(p, s.nB) * 2) / 2, 0, s.limits.dMax)) }), s.nB),
      H('lA', s.handles.lA, (p) => patch(sel.id, { lA: clamp(Math.round(dot1(p, c.a!)), s.limits.lMinA, s.limits.lMaxA) }), c.a!),
      H('lB', s.handles.lB, (p) => patch(sel.id, { lB: clamp(Math.round(dot1(p, c.b!)), s.limits.lMinB, s.limits.lMaxB) }), c.b!),
    )
  }
  if (sel?.kind === 'area' && tool === 'select') {
    sel.pts.forEach((pt, i) =>
      handles.push(
        <g
          key={i}
          className="handle"
          transform={`translate(${pt[0]} ${pt[1]})`}
          {...handleProps((p) => patch(sel.id, { pts: sel.pts.map((q, j) => (j === i ? snap(p) : q)) }))}
        >
          <circle r={18 * px} fill="transparent" />
          <circle r={6.5 * px} className="handle-dot" strokeWidth={2 * px} />
        </g>,
      ),
    )
  }

  // a selected street: drag the lines between its lanes, and the ends of its crosswalk
  const legSel = selected?.startsWith('leg:') && tool === 'select' ? site.legs[Number(selected.slice(4))] : null
  const legLine = legSel ? props.lines[legSel.id] : null
  const widths: React.ReactNode[] = []
  if (legSel && legLine) {
    const line = legLine
    const lv = legView(legSel, line.hi - line.lo, design, view)
    const dir = unit(legSel.dir)
    const base = add(line.c, mul(dir, Math.min(24, legSel.run * 0.35)))
    const r2 = (p: Pt): Pt => [round1(p[0]), round1(p[1])]
    const snapCurb = (p: Pt): Pt => {
      let best: { pt: Pt; d: number } = { pt: p, d: 25 }
      for (const c of site.curbs) {
        const q = closestOnPath(c, p)
        if (q.d < best.d) best = q
      }
      return [round1(best.pt[0]), round1(best.pt[1])]
    }
    for (const [i, l] of (legSel.paint ?? []).entries()) {
      const a = add(add(base, mul(line.n, l.o)), mul(dir, -7))
      const b = add(add(base, mul(line.n, l.o)), mul(dir, 7))
      widths.push(<path key={`t${i}`} d={pathD([a, b])} className={`paint-tick paint-${l.k}`} strokeWidth={3 * px} />)
    }
    let off = line.lo
    lv.strips.forEach((s, i) => {
      const lo = off
      off += s.w
      const mid = add(base, mul(line.n, lo + s.w / 2))
      if (s.w * cam.k >= 22)
        widths.push(
          <g key={`w${i}`} className="lane-w" transform={`translate(${mid[0]} ${mid[1]}) scale(${px})`}>
            <rect x={-15} y={-10} width={30} height={20} rx={10} />
            <text y={4.5}>{Number.isInteger(s.w) ? s.w : s.w.toFixed(1)}</text>
          </g>,
        )
      const next = lv.strips[i + 1]
      if (!next) return
      const hi = off + next.w
      handles.push(
        H(
          `d${i}`,
          add(base, mul(line.n, off)),
          (p) => {
            let at = clamp(dot(sub(p, line.c), line.n), lo + 2, hi - 2)
            // settle onto a painted line found in the photo when one is within a foot
            const near = (legSel.paint ?? []).filter((l) => Math.abs(l.o - at) < 1 && l.o > lo + 2 && l.o < hi - 2).sort((x, y) => Math.abs(x.o - at) - Math.abs(y.o - at))[0]
            if (near) at = near.o
            const w = near ? Math.round((at - lo) * 10) / 10 : Math.round((at - lo) * 2) / 2
            const rest = Math.round((hi - lo - w) * 10) / 10
            props.onLeg(legSel.id, { strips: lv.strips.map((x, j) => (j === i ? { ...x, w } : j === i + 1 ? { ...x, w: rest } : x)) }, false)
          },
          line.n,
        ),
      )
    })
    ;(['a', 'b'] as const).forEach((end) =>
      handles.push(
        <g
          key={`x${end}`}
          className="handle handle-x"
          transform={`translate(${line[end][0]} ${line[end][1]})`}
          {...handleProps((p) => props.onLeg(legSel.id, { cross: end === 'a' ? [snapCurb(p), r2(line.b)] : [r2(line.a), snapCurb(p)] }, false))}
        >
          <title>Drag to where the crosswalk meets this curb</title>
          <circle r={18 * px} fill="transparent" />
          <rect x={-6.5 * px} y={-6.5 * px} width={13 * px} height={13 * px} rx={3 * px} className="handle-dot" strokeWidth={2 * px} />
        </g>,
      ),
    )
  }

  const takenCorners = new Set(design.items.filter((i) => i.kind === 'bump').map((i) => (i as Bump).corner))
  const half = site.half
  const barFt = [5, 10, 20, 25, 50, 100].find((f) => f * cam.k >= 70) ?? 100

  return (
    <div ref={wrap} className="canvas-wrap">
      <svg
        ref={svg}
        className={`canvas ${tool === 'draw' ? 'is-drawing' : ''}`}
        width={size.w}
        height={size.h}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id="site-clip">
            <rect x={-half} y={-half} width={half * 2} height={half * 2} rx={6} />
          </clipPath>
          <clipPath id="road-clip">
            <path d={site.road.map(polyD).join('')} clipRule="evenodd" />
          </clipPath>
          <pattern id="hatch" width={3} height={3} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={3} height={3} fill="#4a4e55" />
            <rect width={0.7} height={3} fill="#fff" />
          </pattern>
        </defs>
        <g transform={`translate(${cam.tx} ${cam.ty}) scale(${cam.k})`}>
          <g clipPath="url(#site-clip)">
            {backdrop === 'photo' ? (
              <image href={site.photo} x={-half} y={-half} width={half * 2} height={half * 2} preserveAspectRatio="none" />
            ) : (
              <g>
                <rect x={-half} y={-half} width={half * 2} height={half * 2} className="plan-ground" />
                {site.extras
                  .filter((x) => x.kind !== 'median')
                  .map((x, i) => (
                    <path key={i} d={polyD(x)} className={`plan-${x.kind}`} />
                  ))}
                {site.buildings?.map((b, i) => (
                  <path key={`b${i}`} d={pathD(b, true)} className="plan-building" />
                ))}
                {site.road.map((p, i) => (
                  <path key={i} d={polyD(p)} fillRule="evenodd" className="plan-road" />
                ))}
                {site.extras
                  .filter((x) => x.kind === 'median')
                  .map((x, i) => (
                    <path key={i} d={polyD(x)} className="plan-median" />
                  ))}
              </g>
            )}
            {props.own && backdrop === 'photo' && (
              <image
                href={props.own.url}
                x={-props.own.w / 2}
                y={-props.own.w / props.own.aspect / 2}
                width={props.own.w}
                height={props.own.w / props.own.aspect}
                opacity={props.own.opacity}
                preserveAspectRatio="none"
                transform={`translate(${props.own.x} ${props.own.y}) rotate(${props.own.rot})`}
                className={props.aligning ? 'own is-aligning' : 'own'}
                {...(props.aligning
                  ? {
                      onPointerDown: (e: React.PointerEvent) => {
                        e.stopPropagation()
                        ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
                        const p = toWorld(e)
                        ownGrab.current = [p[0] - props.own!.x, p[1] - props.own!.y]
                      },
                      onPointerMove: (e: React.PointerEvent) => {
                        const g = ownGrab.current
                        if (!g || !(e.currentTarget as Element).hasPointerCapture(e.pointerId)) return
                        const p = toWorld(e)
                        props.onOwn({ x: p[0] - g[0], y: p[1] - g[1] })
                      },
                      onPointerUp: () => {
                        ownGrab.current = null
                      },
                    }
                  : {})}
              />
            )}
            {site.curbs.map((c, i) => (
              <path key={i} d={pathD(c)} className={`curb curb-${backdrop}`} vectorEffect="non-scaling-stroke" />
            ))}
            <Lanes site={site} design={design} view={view} backdrop={backdrop} lines={props.lines} selectedLeg={legSel ? legSel.id : null} selectedStrip={props.strip} />

            {shapes.map(({ it, o }) => (
              <g key={it.id} data-hit="item" data-id={it.id} className={`item finish-${it.finish} ${it.built && backdrop === 'photo' ? 'is-ghost' : ''}`}>
                <path d={pathD(o.poly, true)} className="item-fill" style={it.finish === 'paint' ? { fill: PAINTS[it.color] ?? PAINTS[0] } : undefined} />
                <path d={pathD(o.edge)} className="item-edge" />
                {it.finish === 'paint' && o.posts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={0.75} className="post" />)}
                {it.id === selected && <path d={pathD(o.poly, true)} className="item-select" vectorEffect="non-scaling-stroke" />}
              </g>
            ))}

            {tool === 'draw' && draft.length > 0 && (
              <g className="draft">
                <path d={pathD(hover ? [...draft, ...(curbBetween(site.curbs, draft[draft.length - 1], hover) || []), hover] : draft)} vectorEffect="non-scaling-stroke" />
                {draft.map((p, i) => (
                  <circle
                    key={i}
                    cx={p[0]}
                    cy={p[1]}
                    r={(i === 0 && draft.length > 2 ? 9 : 5) * px}
                    strokeWidth={2 * px}
                    data-hit={i === 0 && draft.length > 2 ? 'close' : undefined}
                    className={i === 0 && draft.length > 2 ? 'draft-close' : ''}
                  />
                ))}
              </g>
            )}
            {tool === 'draw' && hover && <circle cx={hover[0]} cy={hover[1]} r={4 * px} className="snap-dot" strokeWidth={1.5 * px} />}
          </g>

          {tool === 'select' &&
            site.corners
              .filter((c) => c.ok && !takenCorners.has(c.id))
              .map((c) => {
                const p = cornerAnchor(c)
                return (
                  <g key={c.id} data-hit="corner" data-id={c.id} className="corner-add" transform={`translate(${p[0]} ${p[1]}) scale(${px})`}>
                    <title>Add a bump-out to this corner</title>
                    <circle r={20} fill="transparent" />
                    <circle r={12} className="corner-add-dot" />
                    <path d="M-5 0H5M0 -5V5" />
                  </g>
                )
              })}

          {widths}
          {handles}

          {site.legs.map((leg) => {
            const x = props.crossings[leg.id]
            const p = add(leg.exit, mul(unit(leg.dir), 46))
            const from = view === 'proposed' ? x.existing : x.base
            const to = view === 'proposed' ? x.proposed : x.existing
            const changed = Math.abs(from - to) > 0.05
            return (
              <g key={leg.id} className="leg-label" data-hit="leg" data-id={leg.id} transform={`translate(${p[0]} ${p[1]}) scale(${px})`}>
                <foreignObject x={-90} y={-26} width={180} height={52}>
                  <div className="leg-pill-wrap">
                    <div className="leg-pill">
                      <span className="leg-name">{leg.name}</span>
                      <span className="leg-width">
                        {changed && <s>{Math.round(from)}</s>}
                        <b>{to < 1 ? 'Closed' : `${Math.round(to)} ft`}</b>
                      </span>
                    </div>
                  </div>
                </foreignObject>
              </g>
            )
          })}
        </g>
      </svg>

      <div className={`map-furniture on-${backdrop}`} style={props.narrow ? { left: 14, top: pad.t + 26 } : { left: pad.l + 14, bottom: pad.b + 14 }}>
        <div className="scale-bar" style={{ width: barFt * cam.k }}>
          <span>{barFt} ft</span>
        </div>
        <div className="north" aria-label="North is up">
          N
        </div>
      </div>
      <div className="zoom-buttons" style={{ right: pad.r + 14, bottom: pad.b + 14 }}>
        <button type="button" aria-label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.4)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.4)}>
          −
        </button>
      </div>
    </div>
  )
}
