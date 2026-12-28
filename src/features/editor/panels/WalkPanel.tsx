import { Pencil } from 'lucide-react'
import type { Crosswalk, Leg, LegState, Site, Sure, View } from '@/lib/types'
import { quickAdd, type LegView } from '@/lib/lanes'
import { Button } from '@/components/ui/button'
import { check } from '../model/checks'
import { isRefuge, type LegStats } from '../model/metrics'
import { legTitle } from '../model/names'
import { PanelHead, Section, Tiles, Trust } from './parts'
import { say } from './say'

const art = (kind: Crosswalk) => (
  <svg viewBox="0 0 64 26" className="h-7 w-full rounded-lg bg-[#59635f]" aria-hidden>
    {kind === 'ladder' && [6, 16, 26, 36, 46, 56].map((x) => <rect key={x} x={x - 2.5} y={4} width={5} height={18} fill="#fff" />)}
    {kind === 'lines' && <path d="M2 6H62M2 20H62" stroke="#fff" strokeWidth={2.4} />}
  </svg>
)

export function Distance({ stats, view }: { stats: LegStats; view: View }) {
  const v = view === 'existing' ? stats.now : stats.next
  const saved = Math.round(stats.now.longest) - Math.round(stats.next.longest)
  const secs = stats.now.seconds - stats.next.seconds
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <span className="text-4xl font-semibold tracking-tight tabular-nums">{v.parts.length > 1 ? v.parts.map((p) => Math.round(p)).join(' + ') : Math.round(v.longest)}</span>
        <span className="text-lg text-muted-foreground">ft</span>
        {view === 'proposed' && saved !== 0 && <s className="text-lg text-muted-foreground tabular-nums">{Math.round(stats.now.longest)} ft</s>}
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {v.seconds} seconds in the street at a walking pace of 3.5 ft a second
        {view === 'proposed' && secs > 0 ? `, ${secs} fewer than today.` : '.'}
        {v.parts.length > 1 && ' You can wait on the island and cross one part at a time.'}
      </p>
    </div>
  )
}

const SEEN: Record<Sure, string[]> = {
  3: ['The aerial photo shows this clearly.'],
  2: ['This is the best reading of the aerial photo, but the paint may be worn or in shade.'],
  1: ['The aerial photo is hard to read here, so check it.'],
}

export function WalkPanel({ site, leg, view, now, today, stats, onLeg, onBack, onLanes }: { site: Site; leg: Leg; view: View; now: LegView; today: LegView; stats: LegStats; onLeg: (p: LegState) => void; onBack: () => void; onLanes: () => void }) {
  const { name, side } = legTitle(site, leg)
  const isle = quickAdd(now.strips, 'median', leg)
  const has = now.strips.some(isRefuge)
  const warn = check(leg, now.strips, today.strips, now.xw, site.control).find((c) => /cross \d/.test(c.text))
  return (
    <div className="flex flex-col gap-5">
      <PanelHead title="Crosswalk" sub={`${name}, ${side}`} onBack={onBack} />
      <Distance stats={stats} view={view} />
      <Section title="Markings" aside={view === 'existing' ? <Trust sure={leg.xwSure} why={SEEN[leg.xwSure]} mine={today.edited && now.xw !== leg.xw ? 'fixed' : undefined} /> : undefined}>
        <Tiles
          label="Crosswalk markings"
          value={now.xw}
          onPick={(xw: Crosswalk) => onLeg({ xw })}
          options={[
            { id: 'none', label: 'Unmarked', art: art('none') },
            { id: 'lines', label: 'Two lines', art: art('lines') },
            { id: 'ladder', label: 'High visibility', art: art('ladder') },
          ]}
        />
        <p className="text-xs leading-4 text-muted-foreground">Bold bars are seen from much farther away than two thin lines. Drag the square handles on the map to move either end along its curb.</p>
        {warn && <p className="rounded-2xl bg-amber-100 px-3 py-2 text-sm text-amber-950">{warn.text}</p>}
      </Section>
      {view === 'proposed' && !has && !leg.flow && (
        <Button
          variant="secondary"
          size="lg"
          className="pointer-coarse:h-11"
          aria-disabled={!isle.ok}
          onClick={() => {
            if (!isle.ok) return void say(isle.why)
            onLeg({ strips: isle.strips })
            say('Added an island to wait on halfway across')
          }}
        >
          Add a refuge island
        </Button>
      )}
      <Button variant="outline" size="lg" className="pointer-coarse:h-11" onClick={onLanes}>
        <Pencil /> Change the lanes of {name}
      </Button>
    </div>
  )
}
