import { Minus, Plus, Repeat2, Trash2 } from 'lucide-react'
import type { Area, Bump, Item, Leg, LegState, Site, Strip } from '@/lib/types'
import { centroid } from '@/lib/geom'
import { hasDir, moveStrip, removeStrip, setWidth, type Edit } from '@/lib/lanes'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { at, type Frame } from '../model/frame'
import { outline } from '../model/items'
import { dirWords, flipped, ft } from '../model/names'
import { kindLabel } from '../panels/kinds'
import { FlowArrow, KindIcon, Tip } from '../panels/parts'
import { say } from '../panels/say'
import { Swatches } from '../panels/ItemPanel'
import { useCamera, type Camera } from './camera'
import { Pin } from './Pin'
import { workStation } from './snap'

const shell = 'flex items-center gap-0.5 rounded-2xl bg-background p-1 shadow-lg ring-1 ring-foreground/10 whitespace-nowrap'

/** The few things most often done to a lane, right beside it on the map. */
export function LaneBar({ camera, frame, leg, strips, i, onLeg, onStrip }: { camera: Camera; frame: Frame; leg: Leg; strips: Strip[]; i: number; onLeg: (p: LegState) => void; onStrip: (i: number | null) => void }) {
  const s = strips[i]
  const mid = (leg.lo + leg.hi) / 2
  const spot = at(frame, workStation(frame) + 15, mid)
  const apply = (e: Edit) => {
    if (!e.ok) return void say(e.why)
    onLeg({ strips: e.strips })
    onStrip(e.sel)
  }
  const flip = flipped(leg)
  // beside the street rather than on it, on whichever side has room
  const move = useCamera(camera, (c) => {
    const [x, y] = c.toScreen(spot)
    const half = Math.round(((leg.hi - leg.lo) / 2) * c.cam.k)
    const { size, pad } = c
    const W = 376
    if (Math.abs(leg.dir[1]) > 0.6) {
      const right = size.w - pad.r - 8 - x - W
      const left = x - 8 - W
      // tight on both sides: lean over the outer lane of the roomier one rather than sit in the middle
      if (right >= left || right > half + 26) return `calc(50% + ${Math.round(Math.min(half + 26, right))}px) 0`
      return `calc(-50% - ${Math.round(Math.min(half + 26, left))}px) 0`
    }
    // clear of the street above or below; failing that, along the top
    const across = Math.round(Math.max(W / 2 + 12, Math.min(size.w - pad.r - W / 2 - 12, x)) - x)
    const up = y - half - 42 > pad.t + 30 ? -half - 42 : y + half + 42 < size.h - pad.b - 30 ? half + 42 : Math.round(pad.t + 30 - y)
    return `${across}px ${up}px`
  })
  const nudge = (d: number) => {
    const to = i + (flip ? -d : d)
    if (to < 0 || to >= strips.length) return
    onLeg({ strips: moveStrip(strips, i, to) })
    onStrip(to)
  }
  return (
    <Pin camera={camera} at={spot} z={40}>
      <div data-pin className={shell} style={{ translate: move }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <span className="flex items-center gap-1.5 pr-1 pl-2 text-sm font-medium">
          <KindIcon k={s.k} className="size-4.5 text-leaf" />
          {kindLabel(s)}
        </span>
        <Separator orientation="vertical" className="mx-0.5 h-5!" />
        <Tip tip="Narrower" keys="↓">
          <Button variant="ghost" size="icon" aria-label="Narrower" onClick={() => apply(setWidth(strips, i, (Math.ceil(s.w * 2 - 0.05) - 1) / 2))}><Minus /></Button>
        </Tip>
        <output className="min-w-10 text-center text-sm font-semibold tabular-nums">{ft(s.w)} ft</output>
        <Tip tip="Wider" keys="↑">
          <Button variant="ghost" size="icon" aria-label="Wider" onClick={() => apply(setWidth(strips, i, (Math.floor(s.w * 2 + 0.05) + 1) / 2))}><Plus /></Button>
        </Tip>
        <Separator orientation="vertical" className="mx-0.5 h-5!" />
        <Tip tip="Move one place over" keys="Shift ←">
          <Button variant="ghost" size="icon" aria-label="Move left" disabled={flip ? i === strips.length - 1 : i === 0} onClick={() => nudge(-1)}><Shift way={-1} /></Button>
        </Tip>
        <Tip tip="Move one place over" keys="Shift →">
          <Button variant="ghost" size="icon" aria-label="Move right" disabled={flip ? i === 0 : i === strips.length - 1} onClick={() => nudge(1)}><Shift way={1} /></Button>
        </Tip>
        {hasDir(s.k) && s.d !== 'both' && !leg.flow && (
          <Tip tip={`Turn around. Now ${dirWords(leg, s)}.`}>
            <Button variant="ghost" size="icon" aria-label="Change direction" onClick={() => apply({ ok: true, strips: strips.map((x, j) => (j === i ? { ...x, d: x.d === 'in' ? 'out' : 'in' } : x)), sel: i })}>
              <FlowArrow leg={leg} d={s.d} className="size-4" />
            </Button>
          </Tip>
        )}
        <Tip tip="Remove" keys="Del">
          <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="Remove this lane" onClick={() => apply(removeStrip(strips, i))}><Trash2 /></Button>
        </Tip>
      </div>
    </Pin>
  )
}

const Shift = ({ way }: { way: 1 | -1 }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={way > 0 ? { scale: '-1 1' } : undefined}>
    <path d="M4 5v14M20 12H9m4-4-4 4 4 4" />
  </svg>
)

const NEXT: Record<Item['finish'], { to: Item['finish']; label: string }> = {
  paint: { to: 'concrete', label: 'Paint and posts' },
  concrete: { to: 'planted', label: 'Concrete' },
  planted: { to: 'paint', label: 'Planted' },
}

export function ItemBar({ camera, site, item, patch, onRemove }: { camera: Camera; site: Site; item: Item; patch: (p: Partial<Bump> | Partial<Area>) => void; onRemove: () => void }) {
  const o = outline(site, item)
  if (!o) return null
  const top = Math.min(...o.poly.map((p) => p[1]))
  const f = NEXT[item.finish]
  return (
    <Pin camera={camera} at={[centroid(o.poly)[0], top]} z={40}>
      <div data-pin className={shell} style={{ translate: '0 -58px' }} onPointerDown={(e) => e.stopPropagation()}>
        <Tip tip={`Change to ${NEXT[f.to].label.toLowerCase()}`}>
          <Button variant="ghost" onClick={() => patch({ finish: f.to })}>
            <Repeat2 className="text-leaf" /> {f.label}
          </Button>
        </Tip>
        {item.finish === 'paint' && <Swatches item={item} patch={patch} small />}
        <Separator orientation="vertical" className="mx-0.5 h-5!" />
        <Tip tip="Remove" keys="Del">
          <Button variant="ghost" size="icon" className="text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="Remove" onClick={onRemove}><Trash2 /></Button>
        </Tip>
      </div>
    </Pin>
  )
}
