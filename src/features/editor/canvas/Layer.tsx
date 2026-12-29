import { memo, useMemo } from 'react'
import type { Backdrop, Design, Item, Site, View } from '@/lib/types'
import { buildBump, crosswalkPath, pathD } from '@/lib/geom'
import { legView } from '@/lib/lanes'
import { locate, makeFrame, type Frame } from '../model/frame'
import { cornerSide, outline, type Outline } from '../model/items'
import { shown } from '../model/metrics'
import { C, PAINTS } from './palette'
import { polyD } from './snap'
import { Post, Street, type Look } from './Street'
import { Tree } from './symbols'

/** How far up each street the bump-outs beside it reach, so parking starts after them. */
function clearance(site: Site, items: Item[], fs: Frame[]) {
  const out = fs.map((_, i) => ({ left: site.legs[i].park?.[0] ?? 0, right: site.legs[i].park?.[1] ?? 0 }))
  for (const it of items) {
    if (it.kind !== 'bump' || !site.corners[it.corner]?.ok) continue
    const c = site.corners[it.corner]
    const { curb } = buildBump(c, it)
    for (const [id, p, d] of [[c.legA, curb[0], it.dA], [c.legB, curb[curb.length - 1], it.dB]] as const) {
      if (d < 1) continue
      const side = cornerSide(site, it.corner, fs[id])
      out[id][side] = Math.max(out[id][side], locate(fs[id], p).s + 2)
    }
  }
  return out
}

export const ItemShape = memo(function ItemShape({ it, o, faint }: { it: Item; o: Outline; faint?: boolean }) {
  const poly = pathD(o.poly, true)
  if (it.finish === 'paint')
    return (
      <g opacity={faint ? 0.55 : 1}>
        <path d={poly} fill={PAINTS[it.color] ?? PAINTS[0]} fillOpacity={faint ? 0.5 : 0.96} />
        <path d={pathD(o.edge)} fill="none" stroke={C.white} strokeWidth={0.6} strokeLinejoin="round" />
        {!faint && o.posts.map((p, i) => <Post key={i} p={p} />)}
      </g>
    )
  const planted = it.finish === 'planted'
  return (
    <g opacity={faint ? 0.6 : 1}>
      <path d={poly} fill={C.concrete} />
      {planted && <path d={poly} fill={C.planted} stroke={C.concrete} strokeWidth={3.4} strokeLinejoin="round" />}
      <path d={pathD(o.edge)} fill="none" stroke={C.concreteEdge} strokeWidth={0.9} strokeLinejoin="round" />
      {planted && o.posts.filter((_, i) => i % 2 === 1).map((p, i) => {
        // plants sit back from the curb, toward the middle of the shape
        const m = o.poly.reduce((n, q) => [n[0] + q[0] / o.poly.length, n[1] + q[1] / o.poly.length], [0, 0])
        const k = 3.4 / Math.max(6, Math.hypot(m[0] - p[0], m[1] - p[1]))
        return <Tree key={i} at={[p[0] + (m[0] - p[0]) * k, p[1] + (m[1] - p[1]) * k]} r={1.3} />
      })}
    </g>
  )
})

interface Props {
  uid: string
  site: Site
  design: Design
  view: View
  backdrop: Backdrop
}

/** Everything drawn on the street in one view: today, or the proposal. */
export const Layer = memo(function Layer({ uid, site, design, view, backdrop }: Props) {
  const fs = useMemo(
    () => site.legs.map((leg) => makeFrame(leg, legView(leg, design, view).cross)),
    [site, design, view],
  )
  const items = useMemo(() => shown(design, view), [design, view])
  const clear = useMemo(() => clearance(site, items, fs), [site, items, fs])
  const shapes = useMemo(() => items.map((it) => ({ it, o: outline(site, it) })).filter((x): x is { it: Item; o: Outline } => !!x.o), [site, items])
  const photo = backdrop === 'photo'
  return (
    <g pointerEvents="none">
      <clipPath id={`${uid}-road`}>
        <path d={site.road.map(polyD).join('')} clipRule="evenodd" />
      </clipPath>
      {/* lane lines and crosswalks stop where a bump-out or drawn area begins */}
      <clipPath id={`${uid}-open`}>
        <path d={`M-2000-2000H2000V2000H-2000Z${shapes.map(({ o }) => pathD(o.poly, true)).join('')}`} clipRule="evenodd" />
      </clipPath>
      {photo && <path d={site.curbs.map((c) => pathD(c)).join('')} fill="none" stroke={C.white} strokeOpacity={0.55} strokeWidth={1.2} vectorEffect="non-scaling-stroke" />}
      <g clipPath={`url(#${uid}-road)`}><g clipPath={`url(#${uid}-open)`}>
        {site.legs.map((leg, i) => {
          const v = legView(leg, design, view)
          const plan = view === 'proposed' ? design.plan?.[leg.id] : undefined
          // over the photo, only what the proposal changes is repainted; the rest stays as photographed
          const look: Look = !photo ? 'plan' : plan?.strips ? 'full' : 'light'
          return <Street key={leg.id} uid={uid} frame={fs[i]} strips={v.strips} xw={v.xw} look={look} freshWalk={!!(plan?.xw || plan?.cross) && v.xw !== 'none'} stops={site.control === 'signal' || leg.stop} clear={clear[i]} />
        })}
      </g></g>
      {site.walks && <path d={site.walks.map((w) => crosswalkPath(...w.ends, w.kind, w.width)).join('')} fill={C.white} opacity={0.95} clipPath={`url(#${uid}-open)`} />}
      {shapes.map(({ it, o }) => <ItemShape key={it.id} it={it} o={o} faint={photo && it.built} />)}
    </g>
  )
})
