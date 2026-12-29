import type { ReactNode } from 'react'
import { ArrowUp, Bike, Bus, Car, Check, ChevronLeft, CircleHelp, CircleParking, CornerUpLeft, Footprints, Minus, Plus, TramFront, TreeDeciduous, type LucideProps } from 'lucide-react'
import type { Leg, Strip, StripKind, Sure } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Kbd } from '@/components/ui/kbd'
import { flipped, ft } from '../model/names'
import { FILL } from './kinds'

const Hatch = (p: LucideProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={p.className} aria-hidden>
    <path d="M6 3v18M18 3v18M6 10l12-5M6 15.500l12-5M6 21l12-5" />
  </svg>
)
const ICONS: Record<StripKind, (p: LucideProps) => ReactNode> = {
  drive: (p) => <Car {...p} />,
  turn: (p) => <CornerUpLeft {...p} />,
  bus: (p) => <Bus {...p} />,
  bike: (p) => <Bike {...p} />,
  parking: (p) => <CircleParking {...p} />,
  buffer: (p) => <Hatch {...p} />,
  median: (p) => <TreeDeciduous {...p} />,
  walk: (p) => <Footprints {...p} />,
  rail: (p) => <TramFront {...p} />,
}
export const KindIcon = ({ k, ...p }: { k: StripKind } & LucideProps) => ICONS[k](p)

/** An arrow pointing the way traffic moves on the map. */
export function FlowArrow({ leg, d, className }: { leg: Pick<Leg, 'dir'>; d: Strip['d']; className?: string }) {
  if (!d) return null
  const a = (Math.atan2(leg.dir[1], leg.dir[0]) * 180) / Math.PI + 90
  const one = (turn: number) => <ArrowUp aria-hidden className={cn('size-3.5', className)} strokeWidth={2.6} style={{ rotate: `${turn}deg` }} />
  if (d === 'both') return <span className="flex -space-x-1">{one(a)}{one(a + 180)}</span>
  return one(d === 'out' ? a : a + 180)
}

/** A street in cross-section, small enough for a list. Same colours as the drawing. */
export function MiniStreet({ leg, strips, className }: { leg: Pick<Leg, 'dir'>; strips: Strip[]; className?: string }) {
  const list = flipped(leg) ? [...strips].reverse() : strips
  return (
    <span className={cn('flex h-3 w-full gap-px overflow-hidden rounded-[5px] ring-2 ring-[#cfd8cc]', className)} aria-hidden>
      {list.map((s, i) => (
        <span key={i} style={{ flex: `${s.w} 0 0`, background: s.k === 'buffer' ? `repeating-linear-gradient(135deg, #9aa5a0 0 2px, #fff 2px 3.500px)` : FILL[s.k] }} />
      ))}
    </span>
  )
}

export function Tip({ children, tip, keys, side }: { children: ReactNode; tip: ReactNode; keys?: string; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip delayDuration={350}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={6}>
        {tip}
        {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

export function Stepper({ label, value, unit = 'ft', onStep, less, more, className }: { label: string; value: number; unit?: string; onStep: (by: 1 | -1) => void; less?: boolean; more?: boolean; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex items-center rounded-2xl bg-muted p-0.5', className)}>
      <Button variant="ghost" size="icon-sm" className="hover:bg-background pointer-coarse:size-10" aria-label={`${label}: less`} disabled={less === false} onClick={() => onStep(-1)}>
        <Minus />
      </Button>
      <output className="min-w-14 text-center text-sm font-semibold tabular-nums">
        {ft(value)} <span className="font-normal text-muted-foreground">{unit}</span>
      </output>
      <Button variant="ghost" size="icon-sm" className="hover:bg-background pointer-coarse:size-10" aria-label={`${label}: more`} disabled={more === false} onClick={() => onStep(1)}>
        <Plus />
      </Button>
    </div>
  )
}

const SURE: Record<Sure, { label: string; dot: string; more: string }> = {
  1: { label: 'A guess', dot: 'bg-amber-400', more: 'We worked these lanes out from the street’s width and public records. Compare them with the photo.' },
  2: { label: 'Likely right', dot: 'bg-lime-500', more: 'Records and the photo mostly agree on these lanes.' },
  3: { label: 'Matches the photo', dot: 'bg-emerald-500', more: 'What shows in the 2025 photo and the records point clearly to these lanes. About one street in ten marked this way still has something off, so a quick look is worth it.' },
}

const READ = { label: 'Read up close', dot: 'bg-emerald-500', more: 'This street was measured on its own on the enlarged 2025 photo, with more care than the automatic reading most streets get. Nobody has checked it on site.' }

/** How far to trust what is drawn as today's street, and why. */
export function Trust({ sure, why, read, mine, className }: { sure: Sure; why: string[]; read?: boolean; mine?: 'fixed' | 'confirmed'; className?: string }) {
  const s = read ? READ : SURE[sure]
  if (mine)
    return (
      <span className={cn('inline-flex h-7 items-center gap-1.5 rounded-full bg-secondary px-2.5 text-xs font-medium', className)}>
        <Check className="size-3.5 text-leaf" strokeWidth={3} />
        {mine === 'fixed' ? 'Fixed by you' : 'Confirmed by you'}
      </span>
    )
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn('relative inline-flex h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-medium outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50', className)}>
          <span className={cn('size-2 rounded-full', s.dot)} />
          {s.label}
          <CircleHelp className="size-3.5 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="gap-2.5">
        <p>{s.more}</p>
        {why.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {why.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function PanelHead({ title, sub, onBack, children }: { title: ReactNode; sub?: ReactNode; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="flex items-start gap-1.5">
      {onBack && (
        <Tip tip="Whole intersection" keys="Esc">
          <Button variant="ghost" size="icon" className="-ml-2 pointer-coarse:size-11" onClick={onBack} aria-label="Back to the whole intersection">
            <ChevronLeft className="size-5" />
          </Button>
        </Tip>
      )}
      <div className="min-w-0 flex-1 py-0.5">
        <h2 className="text-lg leading-6 font-semibold tracking-tight text-balance">{title}</h2>
        {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </header>
  )
}

export function Section({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2.5', className)}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** One of a few choices, each a tile that can hold a picture. */
export function Tiles<T extends string>({ label, value, options, onPick, cols = 3 }: { label: string; value: T; options: { id: T; label: string; art?: ReactNode }[]; onPick: (v: T) => void; cols?: number }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onPick(o.id)}
          className="flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-2xl border bg-background p-2 text-center text-xs leading-4 font-medium transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:border-ring aria-checked:bg-accent"
        >
          {o.art}
          {o.label}
        </button>
      ))}
    </div>
  )
}
