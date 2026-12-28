import type { OwnPhoto } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { PanelHead } from './parts'

/** Fit someone's own picture to the ground by eye. */
export function AlignPanel({ own, onOwn, onDone, onRemove }: { own: OwnPhoto; onOwn: (p: Partial<OwnPhoto>) => void; onDone: () => void; onRemove: () => void }) {
  const dial = (label: string, key: 'w' | 'rot' | 'opacity', min: number, max: number, step: number, say: (v: number) => string) => (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="font-semibold tabular-nums">{say(own[key])}</span>
      </div>
      <Slider aria-label={label} value={[own[key]]} min={min} max={max} step={step} onValueChange={([v]) => onOwn({ [key]: v })} className="py-1 pointer-coarse:py-3" />
    </div>
  )
  return (
    <div className="flex flex-col gap-5">
      <PanelHead title="Line up your photo" sub="Drag it on the map until its curbs sit on the white curb lines. It stays in this browser and is not part of the link." />
      {dial('Size', 'w', 60, 900, 1, (v) => `${Math.round(v)} ft wide`)}
      {dial('Angle', 'rot', -180, 180, 0.25, (v) => `${v.toFixed(1)}°`)}
      {dial('Strength', 'opacity', 0.2, 1, 0.05, (v) => `${Math.round(v * 100)}%`)}
      <div className="flex gap-2">
        <Button size="lg" className="flex-1 pointer-coarse:h-11" onClick={onDone}>Done</Button>
        <Button size="lg" variant="outline" className="pointer-coarse:h-11" onClick={onRemove}>Remove photo</Button>
      </div>
    </div>
  )
}
