import { Fragment } from 'react'
import type { Backdrop, Design, Pt, Site, Strip, View } from './types'
import { add, dist, dot, mul, pathD, sub, unit, type CrossLine } from './geom'
import { along, hasDir, legPath, legView, offsetPath } from './lanes'

interface Props {
  site: Site
  design: Design
  view: View
  backdrop: Backdrop
  lines: (CrossLine | null)[]
  selectedLeg: number | null
  selectedStrip: number | null
}

const moving = (s: Strip) => s.k === 'drive' || s.k === 'turn'

/** How the line between two neighbouring strips is painted. */
function divider(a: Strip, b: Strip): 'yellow2' | 'yellow' | 'dash' | 'solid' | 'none' {
  if (a.k === 'median' || b.k === 'median') return 'none'
  if (moving(a) && moving(b)) {
    if (a.d === 'both' || b.d === 'both') return 'yellow'
    return a.d === b.d ? 'dash' : 'yellow2'
  }
  if (hasDir(a.k) && hasDir(b.k) && a.d && b.d && a.d !== b.d && a.d !== 'both' && b.d !== 'both') return 'yellow2'
  return 'solid'
}

const ARROW = 'M-4 -0.45H1.2V-1.5L4 0L1.2 1.5V0.45H-4Z'

export default function Lanes({ site, design, view, backdrop, lines, selectedLeg, selectedStrip }: Props) {
  return (
    <g className={`lanes is-${backdrop} is-${view}`} clipPath="url(#road-clip)">
      {site.legs.map((leg) => {
        const line = lines[leg.id]
        if (!line) return null
        const lv = legView(leg, line.hi - line.lo, design, view)
        const dir = unit(leg.dir)
        // the crosswalk runs corner to corner; its bars point along the street
        const span = dist(line.a, line.b)
        const u = unit(sub(line.b, line.a))
        const out: Pt = dot([-u[1], u[0]], dir) > 0 ? [-u[1], u[0]] : [u[1], -u[0]]
        // lanes start behind the crosswalk and follow its skew, so begin the bands early and clip them to it
        const back = 17 + Math.abs(dot(sub(line.b, line.a), dir))
        const path = [add(line.c, mul(dir, -back)), ...legPath(leg, line)]
        const a2 = add(add(line.a, mul(out, 10)), mul(u, -150))
        const b2 = add(add(line.b, mul(out, 10)), mul(u, 150))
        const clip = [a2, b2, add(b2, mul(dir, 700)), add(a2, mul(dir, 700))]
        const edge = (off: number) => offsetPath(path, off)
        const mid = (line.lo + line.hi) / 2
        const band = (a: number, b: number) => pathD([...edge(a), ...edge(b).reverse()], true)
        const offs: number[] = [line.lo]
        for (const s of lv.strips) offs.push(offs[offs.length - 1] + s.w)
        const last = lv.strips.length - 1

        const bars: Pt[][] = []
        const q = (s: number, t: number): Pt => add(add(line.a, mul(u, s)), mul(out, t))
        if (lv.xw === 'ladder') {
          for (let s = 1.5; s <= span - 1.5; s += 4) bars.push([q(s - 1, -1), q(s + 1, -1), q(s + 1, 9), q(s - 1, 9)])
        } else if (lv.xw === 'lines') {
          for (const t of [-1, 9]) bars.push([q(0, t - 0.4), q(span, t - 0.4), q(span, t + 0.4), q(0, t + 0.4)])
        }
        const picked = selectedLeg === leg.id

        return (
          <g key={leg.id} data-hit="leg" data-id={leg.id} className={`leg ${view === 'proposed' && design.plan?.[leg.id] ? 'is-changed' : ''}`}>
            <clipPath id={`leg-clip-${leg.id}`}>
              <path d={pathD(clip, true)} />
            </clipPath>
            <g clipPath={`url(#leg-clip-${leg.id})`}>
              <path d={band(mid - 70, mid + 70)} className="leg-hit" />
              {lv.strips.map((s, i) => (
                <path key={i} data-strip={i} d={band(i === 0 ? mid - 70 : offs[i], i === last ? mid + 70 : offs[i + 1])} className={`strip strip-${s.k}`} />
              ))}
              {picked && selectedStrip != null && lv.strips[selectedStrip] && (
                <path d={band(selectedStrip === 0 ? mid - 70 : offs[selectedStrip], selectedStrip === last ? mid + 70 : offs[selectedStrip + 1])} className="strip-select" />
              )}
              {lv.strips.slice(1).map((s, i) => {
                const kind = divider(lv.strips[i], s)
                const off = offs[i + 1]
                if (kind === 'none') return null
                if (kind === 'yellow2')
                  return (
                    <Fragment key={i}>
                      <path d={pathD(edge(off - 0.45))} className="lane-line lane-yellow" />
                      <path d={pathD(edge(off + 0.45))} className="lane-line lane-yellow" />
                    </Fragment>
                  )
                return <path key={i} d={pathD(edge(off))} className={`lane-line ${kind === 'yellow' ? 'lane-yellow' : ''} ${kind === 'dash' ? 'lane-dash' : ''}`} />
              })}
              {lv.strips.map((s, i) => {
                if (!hasDir(s.k) || !s.d || s.d === 'both' || s.w < 4) return null
                const at = along(edge((offs[i] + offs[i + 1]) / 2), back + Math.min(42, leg.run * 0.5))
                const ang = (Math.atan2(at.d[1], at.d[0]) * 180) / Math.PI + (s.d === 'in' ? 180 : 0)
                const k = s.k === 'bike' ? 0.6 : 1
                return <path key={`a${i}`} d={ARROW} className="lane-arrow" transform={`translate(${at.p[0]} ${at.p[1]}) rotate(${ang}) scale(${k})`} />
              })}
              {picked && <path d={band(line.lo, line.hi)} className="leg-select" vectorEffect="non-scaling-stroke" />}
            </g>
            {bars.length > 0 && (
              <g className="xw">
                {bars.map((b, i) => (
                  <path key={i} d={pathD(b, true)} />
                ))}
              </g>
            )}
          </g>
        )
      })}
    </g>
  )
}
