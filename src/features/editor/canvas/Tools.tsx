import { useRef, useState } from 'react'
import type { Bump, Area, Leg, LegState, Pt, Site, View, Design } from '@/lib/types'
import { add, buildBump, closestOnPath, clamp, dist, dot, mul, round1, sub } from '@/lib/geom'
import { dragLine, legView, limits, tenth } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { at, heading, locate, makeFrame } from '../model/frame'
import { edges } from '../model/metrics'
import { ft } from '../model/names'
import type { Camera } from './camera'
import { useCamera } from './camera'
import { Handle, Pin } from './Pin'
import { workStation } from './snap'
import { angleOf } from './view'

interface LegProps {
  leg: Leg
  design: Design
  view: View
  camera: Camera
  strip: number | null
  onLeg: (p: LegState, how?: 'record' | 'live') => void
  onStrip: (i: number) => void
  checkpoint: () => void
}

/** Drag the lines between lanes, with every width in view. */
export function LaneHandles({ leg, design, view, camera, strip, onLeg, onStrip, checkpoint }: LegProps) {
  const { strips, cross } = legView(leg, design, view)
  const f = makeFrame(leg, cross)
  const s0 = workStation(f)
  const e = edges(leg, strips)
  const turn = angleOf([-heading(f, s0)[1], heading(f, s0)[0]])
  const k = useCamera(camera, (c) => Math.round(c.cam.k * 2) / 2)
  const [pulling, setPulling] = useState<number | null>(null)
  const line = (i: number, o: number) => {
    const lo = e[i]
    const hi = e[i + 2]
    let to = clamp(o, lo + 1, hi - 1)
    // settle onto paint found in the photo when it is close
    const near = leg.paint.filter((p) => Math.abs(p.o - to) < 0.9 && p.o > lo + 1.5 && p.o < hi - 1.5).sort((a, b) => Math.abs(a.o - to) - Math.abs(b.o - to))[0]
    if (near) to = near.o
    const w = near ? tenth(to - lo) : Math.round((to - lo) * 2) / 2
    onLeg({ strips: dragLine(strips, i, w) }, 'live')
  }
  return (
    <>
      {strips.map((s, i) => {
        const room = s.w * k
        if (room < 17 && pulling !== i && pulling !== i - 1) return null
        const low = s.w < limits(s).min - 0.05
        return (
          <Pin key={`w${i}`} camera={camera} at={at(f, s0 - 11, (e[i] + e[i + 1]) / 2)} z={22}>
            <button
              type="button"
              data-pin
              tabIndex={-1}
              onClick={() => onStrip(i)}
              className={cn(
                'min-w-6 rounded-full px-1.5 text-center text-xs leading-5 font-semibold tabular-nums shadow-sm',
                low ? 'bg-amber-300 text-amber-950' : strip === i ? 'bg-primary text-primary-foreground' : 'bg-white/95 text-foreground',
              )}
            >
              {ft(s.w)}
            </button>
          </Pin>
        )
      })}
      {strips.slice(1).map((s, i) => {
        // neighbours that are close together take turns up and down the street
        const tight = Math.min(strips[i].w, s.w) * k < 26
        return (
          <Handle
            key={`h${i}`}
            camera={camera}
            at={at(f, s0 + (tight && i % 2 ? 34 / Math.max(k, 1.5) : 0), e[i + 1])}
            label="Drag to change lane widths"
            axis={turn}
            shape="grip"
            onStart={() => {
              checkpoint()
              setPulling(i)
            }}
            onDrag={(p) => line(i, locate(f, p).o)}
            onEnd={() => setPulling(null)}
            onNudge={(by) => {
              checkpoint()
              onLeg({ strips: dragLine(strips, i, strips[i].w + by / 2) }, 'live')
            }}
          />
        )
      })}
    </>
  )
}

/** Slide either end of a crosswalk along its curb. */
export function WalkHandles({ site, leg, design, view, camera, onLeg, checkpoint }: Omit<LegProps, 'strip' | 'onStrip'> & { site: Site }) {
  const { cross } = legView(leg, design, view)
  const toCurb = (p: Pt): Pt => {
    let best = { pt: p, d: 25 }
    for (const c of site.curbs) {
      const q = closestOnPath(c, p)
      if (q.d < best.d) best = q
    }
    return [round1(best.pt[0]), round1(best.pt[1])]
  }
  const move = (end: 0 | 1, p: Pt) => {
    const q = toCurb(p)
    const other = cross[1 - end]
    if (dist(q, other) < 8) return
    onLeg({ cross: end ? [cross[0], q] : [q, cross[1]] }, 'live')
  }
  const along = leg.dir
  return (
    <>
      {([0, 1] as const).map((end) => (
        <Handle
          key={end}
          camera={camera}
          at={cross[end]}
          label="Drag to where the crosswalk meets this curb"
          shape="square"
          onStart={checkpoint}
          onDrag={(p) => move(end, p)}
          onNudge={(by) => {
            checkpoint()
            move(end, add(cross[end], mul(along, by * 2)))
          }}
        />
      ))}
    </>
  )
}

export type Patch = (p: Partial<Bump> | Partial<Area>, how?: 'record' | 'live') => void

export function BumpHandles({ site, item, camera, patch, checkpoint }: { site: Site; item: Bump; camera: Camera; patch: Patch; checkpoint: () => void }) {
  const c = site.corners[item.corner]
  const s = buildBump(c, item)
  const pi = c.pi!
  const far = (p: Pt, n: Pt) => dot(sub(p, pi), n)
  const half = (v: number) => Math.round(v * 2) / 2
  const start = () => checkpoint()
  const one = (key: 'dA' | 'dB' | 'lA' | 'lB', dir: Pt, lo: number, hi: number, snap: (v: number) => number) => {
    const depth = key[0] === 'd'
    const v = s.fit[key]
    const put = (x: number) => patch({ [key]: clamp(snap(x), lo, Math.max(lo, hi)) }, 'live')
    return (
      <Handle
        key={key}
        camera={camera}
        at={s.handles[key]}
        label={depth ? 'Drag to change how far it reaches into the street' : 'Drag to change its length'}
        axis={angleOf(dir)}
        shape={depth ? 'grip' : 'dot'}
        badge={`${ft(depth ? v : Math.round(v))} ft`}
        badgeAt={depth ? mul(dir, -1) : dir}
        onStart={start}
        onDrag={(p) => put(far(p, dir))}
        onNudge={(by) => {
          checkpoint()
          put(v + (depth ? by / 2 : by))
        }}
      />
    )
  }
  return (
    <>
      {one('dA', s.nA, 0, s.limits.dMax, half)}
      {one('dB', s.nB, 0, s.limits.dMax, half)}
      {one('lA', c.a!, s.limits.lMinA, s.limits.lMaxA, Math.round)}
      {one('lB', c.b!, s.limits.lMinB, s.limits.lMaxB, Math.round)}
    </>
  )
}

export function AreaHandles({ item, camera, patch, checkpoint, snap }: { item: Area; camera: Camera; patch: Patch; checkpoint: () => void; snap: (p: Pt) => Pt }) {
  const { pts } = item
  const k = useCamera(camera, (c) => Math.round(c.cam.k * 2) / 2)
  /** following a curb leaves many points close together: only offer the ones that shape the outline */
  const minor = (i: number) => {
    const a = pts[(i + pts.length - 1) % pts.length]
    const b = pts[(i + 1) % pts.length]
    return Math.min(dist(a, pts[i]), dist(b, pts[i])) * k < 13 && i % 2 === 1
  }
  /** a point being pulled out of the middle of an edge */
  const [adding, setAdding] = useState<{ i: number; base: Pt[]; p: Pt } | null>(null)
  const tapped = useRef({ i: -1, t: 0 })
  const base = adding?.base ?? pts
  const insert = (i: number, p: Pt) => [...base.slice(0, i + 1), p, ...base.slice(i + 1)]
  return (
    <>
      {base.map((p, i) => {
        const q = base[(i + 1) % base.length]
        const mid = mul(add(p, q), 0.5)
        if (adding ? adding.i !== i : dist(p, q) * k < 70) return null
        return (
          <Handle
            key={`m${i}`}
            camera={camera}
            at={adding ? adding.p : mid}
            label="Drag to add a point"
            shape={adding ? 'dot' : 'add'}
            onStart={() => {
              checkpoint()
              setAdding({ i, base: pts, p: mid })
            }}
            onDrag={(to) => {
              const at = snap(to)
              setAdding((a) => a && { ...a, p: at })
              patch({ pts: insert(i, at) }, 'live')
            }}
            onEnd={() => setAdding(null)}
          />
        )
      })}
      {!adding && pts.map((p, i) =>
        minor(i) ? null : (
          <Handle
            key={i}
            camera={camera}
            at={p}
            label={pts.length > 3 ? 'Drag to reshape. Double-tap to remove.' : 'Drag to reshape'}
            onStart={checkpoint}
            onDrag={(to) => patch({ pts: pts.map((v, j) => (j === i ? snap(to) : v)) }, 'live')}
            onTap={() => {
              const now = Date.now()
              if (tapped.current.i === i && now - tapped.current.t < 400 && pts.length > 3) patch({ pts: pts.filter((_, j) => j !== i) })
              tapped.current = { i, t: now }
            }}
          />
        ),
      )}
    </>
  )
}
