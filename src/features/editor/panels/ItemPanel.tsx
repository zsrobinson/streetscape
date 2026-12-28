import { Trash2, TriangleAlert } from 'lucide-react'
import type { Area, Bump, Design, Item, Site, View } from '@/lib/types'
import { buildBump, clamp, MAX_DEPTH, polyArea } from '@/lib/geom'
import { legView } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { FINISHES, PAINT_NAMES, PAINTS } from '../canvas/palette'
import { makeFrame } from '../model/frame'
import { bumpClash, cornerSide, outline } from '../model/items'
import { ft } from '../model/names'
import { PanelHead, Section, Tiles } from './parts'

interface Props<T extends Item> {
  site: Site
  design: Design
  view: View
  item: T
  patch: (p: Partial<Bump> | Partial<Area>, how?: 'record' | 'live') => void
  checkpoint: () => void
  onRemove: () => void
  onBack: () => void
}

function Dial({ label, value, min, max, step = 1, onStart, onChange }: { label: string; value: number; min: number; max: number; step?: number; onStart: () => void; onChange: (v: number) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="font-semibold tabular-nums">{ft(value)} ft</span>
      </div>
      <Slider aria-label={label} value={[value]} min={min} max={Math.max(min + step, max)} step={step} onPointerDown={onStart} onKeyDown={(e) => e.key.startsWith('Arrow') && onStart()} onValueChange={([v]) => onChange(v)} className="py-1 pointer-coarse:py-3" />
    </div>
  )
}

const finishArt = (id: Item['finish'], color: number) => (
  <span
    className="h-7 w-full rounded-lg border-2 border-white shadow-sm ring-1 ring-foreground/10"
    style={{ background: id === 'paint' ? `radial-gradient(circle, #fff 2.5px, transparent 3px) 0 0 / 14px 14px, ${PAINTS[color] ?? PAINTS[0]}` : id === 'concrete' ? '#dde3da' : 'radial-gradient(circle, #6fae76 4px, transparent 4.5px) 0 0 / 15px 13px, #8dc48f' }}
  />
)

export function Finishes({ item, patch }: { item: Item; patch: Props<Item>['patch'] }) {
  return (
    <Section title="Made of">
      <Tiles label="Made of" value={item.finish} onPick={(finish) => patch({ finish })} options={FINISHES.map((f) => ({ id: f.id, label: f.label, art: finishArt(f.id, item.color) }))} />
      {item.finish === 'paint' && <Swatches item={item} patch={patch} />}
      <p className="text-xs leading-4 text-muted-foreground">{FINISHES.find((f) => f.id === item.finish)!.hint}</p>
    </Section>
  )
}

export function Swatches({ item, patch, small }: { item: Item; patch: Props<Item>['patch']; small?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Paint colour" className={cn('flex', small ? 'gap-0.5' : 'gap-1.5')}>
      {PAINTS.map((c, i) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={item.color === i}
          aria-label={PAINT_NAMES[i]}
          onClick={() => patch({ color: i })}
          className={cn('grid place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60 aria-checked:ring-2 aria-checked:ring-leaf', small ? 'size-7' : 'size-9 pointer-coarse:size-11')}
        >
          <span className={cn('rounded-full ring-1 ring-foreground/15', small ? 'size-5' : 'size-7')} style={{ background: c }} />
        </button>
      ))}
    </div>
  )
}

function Built({ item, patch }: { item: Item; patch: Props<Item>['patch'] }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-muted p-3 text-sm">
      <span className="flex-1">
        <span className="font-medium">Already on the street</span>
        <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">Counts as part of today, not your proposal. For things built after the city last mapped its curbs.</span>
      </span>
      <Switch checked={item.built} onCheckedChange={(built) => patch({ built })} className="mt-0.5" />
    </label>
  )
}

const Remove = ({ onRemove }: { onRemove: () => void }) => (
  <Button variant="destructive" size="lg" onClick={onRemove} className="self-start pointer-coarse:h-11">
    <Trash2 /> Remove
  </Button>
)

export function BumpPanel({ site, design, view, item, patch, checkpoint, onRemove, onBack }: Props<Bump>) {
  const c = site.corners[item.corner]
  const A = site.legs[c.legA]
  const B = site.legs[c.legB]
  const s = buildBump(c, item)
  const f = s.fit
  const clash = [
    { leg: A, d: f.dA },
    { leg: B, d: f.dB },
  ].flatMap(({ leg, d }) => {
    const v = legView(leg, design, view)
    const hit = bumpClash(v.strips, cornerSide(site, c.id, makeFrame(leg, v.cross)), d)
    return hit ? [{ leg, d, ...hit }] : []
  })
  const live = (p: Partial<Bump>) => patch(p, 'live')
  const same = A.name === B.name
  const nameA = A.name
  const nameB = same ? `${B.name}, other side` : B.name
  return (
    <div className="flex flex-col gap-5">
      <PanelHead title="Bump-out" sub={same ? A.name : `${A.name} at ${B.name}`} onBack={onBack} />
      {clash.map((x) => (
        <div key={x.leg.id} className="flex flex-col gap-2 rounded-2xl bg-amber-100 p-3 text-sm text-amber-950">
          <p className="flex gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>On {x.leg.name}: {x.text}</span>
          </p>
          <Button size="sm" variant="outline" className="self-start bg-white/70 pointer-coarse:h-10" onClick={() => patch(x.leg === A ? { dA: Math.max(0, f.dA - x.over) } : { dB: Math.max(0, f.dB - x.over) })}>
            Pull it back
          </Button>
        </div>
      ))}
      <Section title="How far it reaches out">
        <Dial label={`Into ${nameA}`} value={f.dA} min={0} max={MAX_DEPTH} step={0.5} onStart={checkpoint} onChange={(dA) => live({ dA })} />
        <Dial label={`Into ${nameB}`} value={f.dB} min={0} max={MAX_DEPTH} step={0.5} onStart={checkpoint} onChange={(dB) => live({ dB })} />
      </Section>
      <Section title="How long it is">
        <Dial label={`Along ${nameA}`} value={Math.round(f.lA)} min={Math.ceil(s.limits.lMinA)} max={Math.floor(s.limits.lMaxA)} onStart={checkpoint} onChange={(lA) => live({ lA })} />
        <Dial label={`Along ${nameB}`} value={Math.round(f.lB)} min={Math.ceil(s.limits.lMinB)} max={Math.floor(s.limits.lMaxB)} onStart={checkpoint} onChange={(lB) => live({ lB })} />
      </Section>
      <Section title="The turn">
        <Dial label="Corner radius" value={Math.round(f.r)} min={2} max={Math.floor(clamp(s.limits.rMax, 3, 25))} onStart={checkpoint} onChange={(r) => live({ r })} />
        <p className="text-xs leading-4 text-muted-foreground">A tighter corner makes drivers slow down to turn. 10 to 15 ft suits most city corners.</p>
      </Section>
      <Finishes item={item} patch={patch} />
      <Built item={item} patch={patch} />
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground tabular-nums">{Math.round(polyArea(s.poly))} sq ft</span>
        <Remove onRemove={onRemove} />
      </div>
    </div>
  )
}

export function AreaPanel({ site, item, patch, onRemove, onBack }: Props<Area>) {
  const o = outline(site, item)
  return (
    <div className="flex flex-col gap-5">
      <PanelHead title="Reclaimed area" sub={`${o ? Math.round(polyArea(o.poly)).toLocaleString('en-US') : 0} sq ft`} onBack={onBack} />
      <p className="text-sm text-muted-foreground">Drag the whole shape to move it, a point to reshape it, or a small dot to add a point.</p>
      <Finishes item={item} patch={patch} />
      <Built item={item} patch={patch} />
      <Remove onRemove={onRemove} />
    </div>
  )
}
