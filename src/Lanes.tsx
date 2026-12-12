import { Fragment } from 'react'
import type { Backdrop, Design, Pt, Site, Strip, View } from './types'
import { add, mul, pathD, unit, type CrossLine } from './geom'
import { along, hasDir, legPath, legView, offsetPath } from './lanes'

interface Props {
  site: Site
  design: Design
  view: View
  backdrop: Backdrop
  lines: (CrossLine | null)[]
  selectedLeg: number | null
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

export default function Lanes({ site, design, view, backdrop, lines, selectedLeg }: Props) {
  return (
    <g className={`lanes is-${backdrop} is-${view}`} clipPath="url(#road-clip)">
      {site.legs.map((leg) => {
        const line = lines[leg.id]
        if (!line) return null
        const lv = legView(leg, line.hi - line.lo, design, view)
        const path = legPath(leg, line)
        const dir = unit(leg.dir)
        const edge = (off: number) => offsetPath(path, off)
        const band = (a: number, b: number) => pathD([...edge(a), ...edge(b).reverse()], true)
        const offs: number[] = [line.lo]
        for (const s of lv.strips) offs.push(offs[offs.length - 1] + s.w)

        const bars: Pt[][] = []
        const q = (s: number, t: number): Pt => add(add(line.c, mul(line.n, s)), mul(dir, t))
        if (lv.xw === 'ladder') {
          for (let s = line.lo + 1.5; s <= line.hi - 1.5; s += 4) bars.push([q(s - 1, -2), q(s + 1, -2), q(s + 1, 8), q(s - 1, 8)])
        } else if (lv.xw === 'lines') {
          for (const t of [-2, 8]) bars.push([q(line.lo, t - 0.4), q(line.hi, t - 0.4), q(line.hi, t + 0.4), q(line.lo, t + 0.4)])
        }

        return (
          <g key={leg.id} data-hit="leg" data-id={leg.id} className={`leg ${view === 'proposed' && design.plan?.[leg.id] ? 'is-changed' : ''}`}>
            <path d={band(line.lo, line.hi)} className="leg-hit" />
            {lv.strips.map((s, i) => (
              <path key={i} d={band(offs[i], offs[i + 1])} className={`strip strip-${s.k}`} />
            ))}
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
              const at = along(edge((offs[i] + offs[i + 1]) / 2), Math.min(30, leg.run * 0.45))
              const ang = (Math.atan2(at.d[1], at.d[0]) * 180) / Math.PI + (s.d === 'in' ? 180 : 0)
              const k = s.k === 'bike' ? 0.6 : 1
              return <path key={`a${i}`} d={ARROW} className="lane-arrow" transform={`translate(${at.p[0]} ${at.p[1]}) rotate(${ang}) scale(${k})`} />
            })}
            {bars.length > 0 && (
              <g className="xw">
                {bars.map((b, i) => (
                  <path key={i} d={pathD(b, true)} />
                ))}
              </g>
            )}
            {selectedLeg === leg.id && <path d={band(line.lo, line.hi)} className="leg-select" vectorEffect="non-scaling-stroke" />}
          </g>
        )
      })}
    </g>
  )
}
