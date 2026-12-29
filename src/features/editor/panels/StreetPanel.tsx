import { useState } from 'react'
import { ArrowLeftRight, Check, Repeat2, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import type { Leg, LegState, Site, Strip, StripKind, View } from '@/lib/types'
import { hasDir, KINDS, kind, limits, quickAdd, removeStrip, sameStrips, setKind, setWidth, type Edit, type LegView } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { check } from '../model/checks'
import { curbName, describe, dirWords, legTitle } from '../model/names'
import { presets, todayOptions } from '../model/presets'
import { CrossSection } from './CrossSection'
import { kindLabel } from './kinds'
import { say } from './say'
import { FlowArrow, KindIcon, MiniStreet, PanelHead, Section, Stepper, Tip, Trust } from './parts'

export interface StreetProps {
  site: Site
  leg: Leg
  view: View
  now: LegView
  today: LegView
  confirmed: boolean
  strip: number | null
  onStrip: (i: number | null) => void
  onLeg: (p: LegState, how?: 'record' | 'live') => void
  onReset: () => void
  checkpoint: () => void
  onBack: () => void
  onView: (v: View) => void
}

const ADDS: StripKind[] = ['bike', 'bus', 'parking', 'median', 'turn', 'buffer', 'walk', 'drive']
const ADD_LABEL: Partial<Record<StripKind, string>> = { median: 'Refuge island', drive: 'Travel lane', walk: 'Sidewalk' }

export function StreetPanel(p: StreetProps) {
  const { site, leg, view, now, today, strip, onStrip, onLeg } = p
  const { strips } = now
  const existing = view === 'existing'
  const { name, side } = legTitle(site, leg)
  const cur = strip != null ? strips[strip] : undefined
  const checks = check(leg, strips, today.strips, now.xw, site.control)
  const ideas = existing ? [] : presets(leg, today.strips)
  const options = existing ? todayOptions(leg, strips) : []
  const [all, setAll] = useState(false)

  const apply = (e: Edit) => {
    if (!e.ok) return void say(e.why)
    onLeg({ strips: e.strips })
    onStrip(e.sel)
    if (e.note) say(e.note)
  }

  return (
    <div className="flex flex-col gap-5">
      <PanelHead title={name} sub={<span className="inline-block first-letter:uppercase">{side}</span>} onBack={p.onBack}>
        {now.edited && (
          <Tip tip={existing ? 'Back to what the data says' : 'Back to today’s layout'}>
            <Button variant="ghost" size="sm" onClick={p.onReset} className="pointer-coarse:h-10">
              <RotateCcw /> Reset
            </Button>
          </Tip>
        )}
      </PanelHead>

      {existing ? (
        <div className="flex flex-col gap-3 rounded-2xl bg-muted p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Does this match the photo?</p>
            <Trust sure={leg.sure} read={leg.read} why={leg.why} mine={p.today.edited ? 'fixed' : p.confirmed ? 'confirmed' : undefined} className="bg-background" />
          </div>
          {!p.today.edited && !p.confirmed && (
            <Button variant="outline" size="sm" className="self-start pointer-coarse:h-10" onClick={() => onLeg({ ok: true })}>
              <Check /> Yes, this is right
            </Button>
          )}
          {options.length > 0 && (
            <>
              <p className="text-xs text-muted-foreground">Not quite? Pick the closest, then adjust below.</p>
              <div className="grid grid-cols-2 gap-2">
                {options.map((o) => (
                  <button key={o.map((s) => s.k + s.d).join()} type="button" onClick={() => onLeg({ strips: o })} className="flex min-h-11 flex-col gap-1.5 rounded-xl border bg-background p-2 text-left text-xs leading-4 outline-none hover:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                    <MiniStreet leg={leg} strips={o} />
                    {describe(o)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="-mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>Today’s layout:</span>
          <Trust sure={leg.sure} read={leg.read} why={leg.why} mine={p.today.edited ? 'fixed' : p.confirmed ? 'confirmed' : undefined} className="h-6" />
          <Button variant="link" size="xs" className="px-0.5 text-leaf pointer-coarse:h-10" onClick={() => p.onView('existing')}>
            Not right? Fix it
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <CrossSection leg={leg} strips={strips} sel={strip} onSel={onStrip} onChange={(s, how) => onLeg({ strips: s }, how)} checkpoint={p.checkpoint} />
        {cur && strip != null ? (
          <LaneControls leg={leg} strips={strips} i={strip} apply={apply} />
        ) : (
          <p className="text-sm text-muted-foreground">Tap a lane to change it. Drag it sideways to move it, or drag a line to trade width.</p>
        )}
      </div>

      {checks.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-live="polite">
          {checks.map((c) => (
            <li key={c.text + c.at}>
              <button
                type="button"
                disabled={c.at == null}
                onClick={() => c.at != null && onStrip(c.at)}
                className={cn('flex w-full gap-2 rounded-2xl px-3 py-2 text-left text-sm leading-5', c.level === 'fix' ? 'bg-amber-100 text-amber-950' : 'bg-muted text-foreground')}
              >
                <TriangleAlert className={cn('mt-0.5 size-4 shrink-0', c.level === 'fix' ? 'text-amber-600' : 'text-muted-foreground')} />
                {c.text}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Section title="Add">
        <div className="grid grid-cols-4 gap-1.5">
          {ADDS.map((k) => {
            const e = quickAdd(strips, k, leg)
            return (
              <Tip key={k} tip={e.ok ? kind(k).hint : e.why} side="bottom">
                <button
                  type="button"
                  aria-disabled={!e.ok}
                  onClick={() => apply(e)}
                  className="flex h-15 flex-col items-center justify-center gap-1 rounded-2xl border bg-background px-0.5 text-[11px] leading-3 font-medium outline-none hover:border-ring hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:opacity-45"
                >
                  <KindIcon k={k} className="size-5 text-leaf" />
                  {ADD_LABEL[k] ?? kind(k).label}
                </button>
              </Tip>
            )
          })}
        </div>
      </Section>

      {ideas.length > 0 && (
        <Section title="Layouts that fit this street">
          <div className="flex flex-col gap-2">
            {(all ? ideas : ideas.slice(0, 4)).map((o) => {
              const on = sameStrips(o.strips, strips)
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onLeg({ strips: o.strips })
                    onStrip(null)
                  }}
                  className="flex flex-col gap-2 rounded-2xl border bg-background p-3 text-left outline-none hover:border-ring hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-ring aria-pressed:bg-accent"
                >
                  <span className="flex items-center justify-between text-sm font-medium">
                    {o.title}
                    {on && <Check className="size-4 text-leaf" strokeWidth={3} />}
                  </span>
                  <MiniStreet leg={leg} strips={o.strips} className="h-4" />
                  <span className="text-xs leading-4 text-muted-foreground">{o.why}</span>
                  {o.mind && <span className="text-xs leading-4 text-amber-800">{o.mind}</span>}
                </button>
              )
            })}
            {ideas.length > 4 && !all && (
              <Button variant="ghost" onClick={() => setAll(true)} className="self-start pointer-coarse:h-11">
                Show {ideas.length - 4} more
              </Button>
            )}
          </div>
        </Section>
      )}

      <Facts leg={leg} />
    </div>
  )
}

/** Everything that can be done to one lane. */
export function LaneControls({ leg, strips, i, apply }: { leg: Leg; strips: Strip[]; i: number; apply: (e: Edit) => void }) {
  const s = strips[i]
  const l = limits(s)
  const turnable = hasDir(s.k)
  const step = (by: 1 | -1) => apply(setWidth(strips, i, by > 0 ? (Math.floor(s.w * 2 + 0.05) + 1) / 2 : (Math.ceil(s.w * 2 - 0.05) - 1) / 2))
  const spin = () => {
    const ways: NonNullable<Strip['d']>[] = s.k === 'turn' || s.k === 'bike' ? ['in', 'out', 'both'] : leg.flow ? ['in', 'out'] : ['in', 'out']
    const d = ways[(ways.indexOf(s.d ?? 'in') + 1) % ways.length]
    apply({ ok: true, strips: strips.map((x, j) => (j === i ? { ...x, d } : x)), sel: i })
  }
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <Select value={s.k} onValueChange={(k) => apply(setKind(strips, i, k as StripKind, leg.flow))}>
          <SelectTrigger className="h-9 min-w-0 flex-1 bg-muted pointer-coarse:h-11!" aria-label="What this lane is for">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((k) => (
              <SelectItem key={k.id} value={k.id} className="pointer-coarse:h-11">
                <KindIcon k={k.id} className="text-leaf" />
                {k.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Stepper label="Width" value={s.w} onStep={step} />
        <Tip tip="Remove this lane" keys="Del">
          <Button variant="ghost" size="icon-lg" className="text-destructive hover:bg-destructive/10 hover:text-destructive pointer-coarse:size-11" onClick={() => apply(removeStrip(strips, i))} aria-label="Remove this lane">
            <Trash2 />
          </Button>
        </Tip>
      </div>
      {turnable && (
        <button type="button" onClick={spin} className="flex min-h-9 items-center gap-2 rounded-2xl bg-muted px-3 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
          <FlowArrow leg={leg} d={s.d} className="size-4 text-leaf" />
          <span className="flex-1 first-letter:uppercase">
            {dirWords(leg, s)}
            {s.d && s.d !== 'both' && <span className="text-muted-foreground">, {s.d === 'in' ? 'toward' : 'away from'} the intersection</span>}
          </span>
          <Repeat2 className="size-4 text-muted-foreground" />
          <span className="sr-only">Change direction</span>
        </button>
      )}
      {(s.k === 'median' || (s.k === 'turn' && s.d === 'both')) && (
        <button
          type="button"
          onClick={() => apply({ ok: true, strips: strips.map((x, j) => (j === i ? { ...x, isle: x.isle ? undefined : 24 } : x)), sel: i })}
          className="flex min-h-9 items-center gap-2 rounded-2xl bg-muted px-3 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
        >
          <ArrowLeftRight className="size-4 text-leaf" />
          {s.k === 'median' ? (s.isle ? 'Make the median run the whole block' : 'Shorten to an island at the crosswalk') : s.isle ? 'Take out the refuge island' : 'Add a refuge island at the crosswalk'}
        </button>
      )}
      <p className="text-xs leading-4 text-muted-foreground">
        {kindLabel(s)}. {s.d === 'both' && s.k !== 'turn' ? `Shared by both directions, so ${l.min} to ${l.max} ft.` : kind(s.k).hint}
      </p>
    </div>
  )
}

export function Facts({ leg }: { leg: Leg }) {
  const lines = [
    leg.aadt && `About ${(Math.round(leg.aadt.n / 100) * 100).toLocaleString('en-US')} vehicles a day${leg.median ? ', both directions' : ''}`,
    leg.speed && leg.speed > 5 && `Posted ${leg.speed} mph`,
    leg.flow && `One way, ${dirWords(leg, { d: leg.flow })}`,
    leg.median && `Divided, with the median along the ${curbName(leg, leg.median)} edge`,
    leg.stop && 'Stop sign here',
  ].filter(Boolean)
  if (!lines.length) return null
  return (
    <Section title={<span className="flex items-center gap-1.5">On record</span>}>
      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
        {lines.map((l) => <li key={String(l)}>{l}</li>)}
      </ul>
    </Section>
  )
}
