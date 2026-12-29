import { memo, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { Design, Item, Pt, Site, View } from '@/lib/types'
import { add, cornerAnchor, mul } from '@/lib/geom'
import { legView } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { at, crossingAt, makeFrame } from '../model/frame'
import type { LegStats } from '../model/metrics'
import type { Sel } from '../model/hit'
import { compass, legTitle } from '../model/names'
import type { Camera } from './camera'
import { useCamera } from './camera'
import { Pin } from './Pin'

interface Props {
  site: Site
  design: Design
  view: View
  camera: Camera
  legs: LegStats[]
  sel: Sel | null
  onSel: (s: Sel) => void
  /** corners with an add button */
  corners: boolean
  onCorner: (id: number) => void
  onAim: (id: number | null) => void
  small: boolean
}

/** Crossing distances, street names and the buttons that add bump-outs, all on the map itself. */
export const Labels = memo(function Labels({ site, design, view, camera, legs, sel, onSel, corners, onCorner, onAim, small }: Props) {
  const fs = useMemo(() => site.legs.map((leg) => makeFrame(leg, legView(leg, design, view).cross)), [site, design, view])
  const far = useCamera(camera, (c) => c.cam.k < (small ? 0.85 : 0.95))
  const spots = useNameSpots(site, camera, fs, small)
  const taken = useMemo(() => new Set(design.items.filter((i): i is Extract<Item, { kind: 'bump' }> => i.kind === 'bump' && (view === 'proposed' || i.built)).map((i) => i.corner)), [design, view])
  const busyLeg = sel && sel.t !== 'item' ? sel.id : null
  return (
    <>
      {site.legs.map((leg, i) => {
        const spot = spots[i]
        if (!spot || busyLeg === leg.id || (small && sel?.t === 'item')) return null
        return (
          <Pin key={`n${leg.id}`} camera={camera} at={spot} z={10}>
            <button
              type="button"
              data-pin
              onClick={() => onSel({ t: 'leg', id: leg.id, strip: null })}
              className="rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-foreground shadow-md ring-1 ring-foreground/10 outline-none hover:bg-primary focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
            >
              <span aria-hidden>{leg.name}</span>
              <span className="sr-only">{`${leg.name}, ${legTitle(site, leg).side}. Edit its lanes.`}</span>
            </button>
          </Pin>
        )
      })}
      {!far &&
        site.legs.map((leg, i) => {
          const { now, next } = legs[i]
          const v = view === 'existing' ? now : next
          const changed = view === 'proposed' && Math.round(now.longest) !== Math.round(next.longest)
          const f = fs[i]
          const mid: Pt = mul(add(f.a, f.b), 0.5)
          if (sel?.t === 'walk' && sel.id === leg.id) return null
          return (
            <Pin key={`x${leg.id}`} camera={camera} at={mid} z={12}>
              <button
                type="button"
                data-pin
                onClick={() => onSel({ t: 'walk', id: leg.id })}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[13px] leading-5 font-semibold whitespace-nowrap tabular-nums shadow-md outline-none focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5',
                  changed && next.longest < now.longest ? 'bg-primary text-primary-foreground hover:bg-primary/85' : 'bg-foreground/85 text-background hover:bg-foreground',
                )}
              >
                {changed && <s className="mr-1 text-[11px] font-normal opacity-85">{Math.round(now.longest)}</s>}
                {v.parts.length > 1 ? v.parts.map((p) => Math.round(p)).join(' + ') : Math.round(v.longest)} ft
                <span className="sr-only">{` to cross ${leg.name}, ${legTitle(site, leg).side}. Edit the crosswalk.`}</span>
              </button>
            </Pin>
          )
        })}
      {corners &&
        !far &&
        site.corners
          .filter((c) => c.ok && !taken.has(c.id))
          .map((c) => (
            <Pin key={`c${c.id}`} camera={camera} at={cornerAnchor(c)} z={14}>
              <button
                type="button"
                data-pin
                aria-label={`Add a bump-out on the ${compass(c.pi!)} corner, where ${site.legs[c.legA].name} meets ${site.legs[c.legB].name}`}
                title="Add a bump-out"
                onClick={() => onCorner(c.id)}
                onPointerEnter={(e) => e.pointerType === 'mouse' && onAim(c.id)}
                onPointerLeave={() => onAim(null)}
                onFocus={() => onAim(c.id)}
                onBlur={() => onAim(null)}
                style={{ translate: outward(c) }}
                className="relative grid size-6 place-items-center rounded-full border-2 border-white bg-leaf text-white shadow-md transition-transform outline-none hover:scale-120 focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
              >
                <Plus className="size-3.5" strokeWidth={3} />
              </button>
            </Pin>
          ))}
    </>
  )
})

/** A little way onto the sidewalk, so the button is clear of the crossing distances. */
const outward = (c: Site['corners'][number]) => {
  const [x, y] = cornerAnchor(c)
  const d = Math.hypot(x, y) || 1
  return `${((x / d) * 11).toFixed(1)}px ${((y / d) * 11).toFixed(1)}px`
}

/** Street names sit up their street, clear of each other and of the panels, wherever the view stops. */
function useNameSpots(site: Site, camera: Camera, fs: ReturnType<typeof makeFrame>[], small: boolean) {
  const [tick, setTick] = useState(0)
  useEffect(() => camera.onRest(() => setTick((t) => t + 1)), [camera])
  return useMemo(() => {
    const { pad, size, cam } = camera
    const placed: { x: number; y: number; w: number }[] = []
    if (!size.w) return []
    const chips = fs.map((f) => camera.toScreen(mul(add(f.a, f.b), 0.5)))
    return site.legs.map((leg, i): Pt | null => {
      const f = fs[i]
      // the two halves of a divided street share one name
      if (site.legs.some((l, j) => j < i && l.name === leg.name && l.dir[0] * leg.dir[0] + l.dir[1] * leg.dir[1] > 0.85)) return null
      const mid = (leg.lo + leg.hi) / 2
      const w = leg.name.length * 6.4 + 24
      const c = crossingAt(f, mid)
      const tries: number[] = []
      for (let s = c + Math.max(24, (small ? 44 : 74) / cam.k); s < f.end + 60; s += 4) tries.push(s)
      // the direction arrows sit around 46 ft back, so cover those only when nowhere else will do
      const arrows = (s: number) => s > c + 33 && s < c + 62
      for (const s of [...tries.filter((s) => !arrows(s)), ...tries.filter(arrows)]) {
        const p = at(f, s, mid)
        const [x, y] = camera.toScreen(p)
        if (x < pad.l + w / 2 + 6 || x > size.w - pad.r - w / 2 - 6 || y < pad.t + 18 || y > size.h - pad.b - 18) continue
        if (placed.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 + 6 && Math.abs(q.y - y) < 30)) continue
        if (chips.some((q) => Math.abs(q[0] - x) < w / 2 + 34 && Math.abs(q[1] - y) < 27)) continue
        if (cam.k < 0.35) return null
        placed.push({ x, y, w })
        return p
      }
      return null
    })
    // tick stands for the camera having come to rest somewhere new
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site, camera, fs, small, tick])
}
