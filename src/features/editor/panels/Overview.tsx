import type { ReactNode } from 'react'
import { ArrowRight, Bike, Bus, Footprints, ImagePlus, Lasso, Plus, Sparkles, Turtle, Undo2, type LucideIcon } from 'lucide-react'
import type { Design, Site, View } from '@/lib/types'
import { legView } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { GOALS, type Goal } from '../model/suggest'
import { hasPlan, headline, type Stats } from '../model/metrics'
import { legTitle } from '../model/names'
import { MiniStreet, Section, Trust } from './parts'

const ICON: Record<Goal, LucideIcon> = { all: Sparkles, short: Footprints, bikes: Bike, slow: Turtle, bus: Bus }

interface Props {
  site: Site
  design: Design
  view: View
  stats: Stats
  /** the suggestion that is on the drawing right now */
  told: { goal: Goal; notes: string[]; empty: boolean } | null
  onSuggest: (g: Goal) => void
  onUndo: () => void
  onLeg: (id: number) => void
  onView: (v: View) => void
  onDraw: () => void
  onCorners: () => void
  marking: boolean
  onPhoto: () => void
  children?: ReactNode
}

export function Overview(p: Props) {
  const { site, design, view, stats, told } = p
  const planned = hasPlan(design)
  const existing = view === 'existing'
  return (
    <div className="flex flex-col gap-6">
      {existing ? (
        <div className="flex flex-col gap-1.5">
          <h2 className="text-xl leading-7 font-semibold tracking-tight">The street today</h2>
          <p className="text-sm text-muted-foreground">Check it against the photo. Tap a street or crosswalk to fix anything that is off, so your proposal starts from the truth.</p>
        </div>
      ) : planned ? (
        <Summary stats={stats} told={told} onUndo={p.onUndo} />
      ) : (
        <div className="flex flex-col gap-3.5">
          <div>
            <h2 className="text-xl leading-7 font-semibold tracking-tight">What should change here?</h2>
            <p className="mt-1 text-sm text-muted-foreground">Start from a suggestion, or tap any street, corner or crosswalk on the map.</p>
          </div>
          <Goals onSuggest={p.onSuggest} />
        </div>
      )}

      <Section title={existing ? 'Streets' : 'Crossing distances'}>
        <ul className="-mx-2 flex flex-col">
          {site.legs.map((leg, i) => {
            const { name, side } = legTitle(site, leg)
            const v = legView(leg, design, view)
            const { now, next } = stats.legs[i]
            const c = existing ? now : next
            const better = !existing && Math.round(now.longest) > Math.round(next.longest)
            return (
              <li key={leg.id}>
                <button type="button" onClick={() => p.onLeg(leg.id)} className="group flex w-full flex-col gap-2 rounded-2xl px-2 py-2.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
                  <span className="flex w-full items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      <span className="block text-xs text-muted-foreground first-letter:uppercase">{side}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm tabular-nums">
                        {better && <s className="mr-1.5 text-xs text-muted-foreground">{Math.round(now.longest)}</s>}
                        <b className={cn('font-semibold', better && 'text-leaf')}>{c.parts.length > 1 ? c.parts.map((x) => Math.round(x)).join(' + ') : Math.round(c.longest)} ft</b>
                      </span>
                      <span className="block text-xs text-muted-foreground tabular-nums">{c.seconds} sec {c.parts.length > 1 ? 'at a time' : 'to cross'}</span>
                    </span>
                  </span>
                  <MiniStreet leg={leg} strips={v.strips} />
                </button>
                {existing && (
                  <div className="px-2 pb-2">
                    <Trust sure={leg.sure} read={leg.read} why={leg.why} mine={v.edited ? 'fixed' : design.today?.[leg.id]?.ok ? 'confirmed' : undefined} className="h-6" />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {!existing && stats.legs.some((l) => l.next.parts.length > 1) && <p className="text-xs text-muted-foreground">Where there is an island to wait on, the longer half counts.</p>}
      </Section>

      {existing ? (
        <Section title="Built since the city’s map">
          <div className="grid grid-cols-2 gap-2">
            <Button variant={p.marking ? 'default' : 'outline'} size="lg" className="pointer-coarse:h-11" aria-pressed={p.marking} onClick={p.onCorners}>
              <Plus /> Bump-out
            </Button>
            <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={p.onDraw}>
              <Lasso /> Painted area
            </Button>
          </div>
          {p.marking && <p className="text-sm text-muted-foreground">Tap the plus on each corner that already has one.</p>}
          <Button variant="secondary" size="lg" className="mt-2 pointer-coarse:h-11" onClick={() => p.onView('proposed')}>
            Go to the proposal <ArrowRight />
          </Button>
        </Section>
      ) : (
        planned && (
          <Section title="Try another idea">
            <Goals onSuggest={p.onSuggest} current={told?.goal} compact />
          </Section>
        )
      )}

      <Facts site={site} />

      <div className="flex flex-col gap-3 border-t pt-4">
        <Button variant="ghost" className="-ml-3 self-start pointer-coarse:h-11" onClick={p.onPhoto}>
          <ImagePlus /> Lay your own photo over the map
        </Button>
        {p.children}
        <p className="text-xs leading-4 text-muted-foreground">
          A sketch for conversation, not an engineering drawing. Aerial photo: State of Maryland, MD iMAP, 2025. Curbs and streets: City of Baltimore. Lanes, signals and buildings: © OpenStreetMap contributors. Traffic counts: Maryland DOT.
        </p>
      </div>
    </div>
  )
}

function Goals({ onSuggest, current, compact }: { onSuggest: (g: Goal) => void; current?: Goal; compact?: boolean }) {
  const [first, ...rest] = GOALS
  return (
    <div className="flex flex-col gap-2">
      {!compact && (
        <Button size="lg" className="h-12 text-[15px]" onClick={() => onSuggest(first.id)}>
          <Sparkles className="size-5!" /> Suggest a design
        </Button>
      )}
      <div className="grid grid-cols-2 gap-2">
        {(compact ? GOALS.filter((g) => g.id !== current) : rest).map((g) => {
          const Icon = ICON[g.id]
          return (
            <button key={g.id} type="button" onClick={() => onSuggest(g.id)} title={g.hint} className="flex min-h-11 items-center gap-2 rounded-2xl border bg-background px-3 py-2 text-left text-sm font-medium outline-none hover:border-ring hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50">
              <Icon className="size-4.5 shrink-0 text-leaf" />
              <span className="leading-4.5">{g.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Summary({ stats, told, onUndo }: { stats: Stats; told: Props['told']; onUndo: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div aria-live="polite">
        <h2 className="text-2xl leading-8 font-semibold tracking-tight text-balance">{headline(stats) ?? 'Your proposal'}</h2>
        {stats.reclaimed >= 50 && !headline(stats)?.includes('sq ft') && <p className="mt-1 text-sm text-muted-foreground">{(Math.round(stats.reclaimed / 10) * 10).toLocaleString('en-US')} sq ft of pavement given back to people</p>}
      </div>
      {told && (
        <div className="rounded-2xl bg-secondary p-3.5 text-sm text-secondary-foreground">
          <p className="font-medium">{told.goal === 'all' ? 'Suggested for you' : `Suggested: ${GOALS.find((g) => g.id === told.goal)!.label.toLowerCase()}`}</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {told.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
          <div className="mt-2.5 flex items-center gap-2">
            <Button variant="outline" size="sm" className="bg-white/70 pointer-coarse:h-10" onClick={onUndo}>
              <Undo2 /> Undo
            </Button>
            <span className="text-xs opacity-75">Everything stays editable.</span>
          </div>
        </div>
      )}
    </div>
  )
}

function Facts({ site }: { site: Site }) {
  const routes = [...new Set(site.stops.flatMap((b) => (b.routes ?? '').split(/[;,]/)).map((r) => r.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const speeds = [...new Set(site.legs.map((l) => l.speed).filter((v): v is number => !!v && v > 5))].sort((a, b) => a - b)
  const stops = [...new Set(site.legs.filter((l) => l.stop).map((l) => l.name))]
  const most = Math.max(0, ...site.legs.map((l) => l.aadt?.n ?? 0))
  const rows: [string, string][] = [
    ['Control', site.control === 'signal' ? 'Traffic signal' : stops.length ? `Stop signs on ${stops.join(' and ')}` : 'No signal or stop signs on record'],
  ]
  if (most) rows.push(['Traffic', `Up to ${(Math.round(most / 100) * 100).toLocaleString('en-US')} vehicles a day`])
  if (speeds.length) rows.push(['Speed limit', speeds.length > 1 ? `${speeds[0]} to ${speeds[speeds.length - 1]} mph` : `${speeds[0]} mph`])
  if (routes.length) rows.push(['Buses', routes.join(', ')])
  return (
    <Section title="About this place">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {site.note && <p className="text-sm text-muted-foreground">{site.note}</p>}
    </Section>
  )
}
