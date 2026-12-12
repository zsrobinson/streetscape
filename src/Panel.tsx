import type { Area, Bump, Finish, Item, Site, View } from './types'
import { buildBump, MAX_DEPTH, polyArea } from './geom'
import { PAINTS, itemOutline, type Crossing } from './Canvas'

interface Props {
  site: Site
  view: View
  item: Item | null
  crossings: Crossing[]
  reclaimed: number
  onChange: (id: string, patch: Partial<Bump> | Partial<Area>) => void
  onRemove: (id: string) => void
  onDone: () => void
  onLeg: (id: number) => void
  onSuggest: () => void
}

function Stepper(p: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  const step = p.step ?? 1
  const set = (v: number) => p.onChange(Math.round(Math.max(p.min, Math.min(p.max, v)) * 2) / 2)
  return (
    <div className="row">
      <span className="row-label">{p.label}</span>
      <div className="stepper">
        <button type="button" aria-label={`Decrease ${p.label}`} disabled={p.value <= p.min} onClick={() => set(p.value - step)}>
          −
        </button>
        <output>
          {Number.isInteger(p.value) ? p.value : p.value.toFixed(1)} <small>ft</small>
        </output>
        <button type="button" aria-label={`Increase ${p.label}`} disabled={p.value >= p.max} onClick={() => set(p.value + step)}>
          +
        </button>
      </div>
    </div>
  )
}

/** Which way a leg heads out of the intersection, to tell apart legs that share a street name. */
function side(dir: [number, number]) {
  const names = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast']
  const i = Math.round((Math.atan2(dir[1], dir[0]) / Math.PI) * 4)
  return `${names[(i + 8) % 8]} leg`
}

const FINISHES: { id: Finish; label: string }[] = [
  { id: 'paint', label: 'Paint and posts' },
  { id: 'concrete', label: 'Concrete' },
  { id: 'planted', label: 'Planted' },
]

function Finishes({ item, onChange }: { item: Item; onChange: (p: Partial<Item>) => void }) {
  return (
    <>
      <div className="seg seg-full" role="radiogroup" aria-label="Finish">
        {FINISHES.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={item.finish === f.id} onClick={() => onChange({ finish: f.id })}>
            {f.label}
          </button>
        ))}
      </div>
      {item.finish === 'paint' && (
        <div className="row">
          <span className="row-label">Paint colour</span>
          <div className="swatches" role="radiogroup" aria-label="Paint colour">
            {PAINTS.map((c, i) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={item.color === i}
                aria-label={`Colour ${i + 1}`}
                style={{ background: c }}
                onClick={() => onChange({ color: i })}
              />
            ))}
          </div>
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={item.built} onChange={(e) => onChange({ built: e.target.checked })} />
        <span>
          Already on the street
          <small>Shows in the Today view. Use it where the city's data is out of date.</small>
        </span>
      </label>
    </>
  )
}

export default function Panel({ site, view, item, crossings, reclaimed, onChange, onRemove, onDone, onLeg, onSuggest }: Props) {
  if (item?.kind === 'bump') {
    const c = site.corners[item.corner]
    const A = site.legs[c.legA]
    const B = site.legs[c.legB]
    const s = buildBump(c, item)
    const f = s.fit
    const set = (p: Partial<Bump>) => onChange(item.id, p)
    return (
      <div className="panel">
        <header className="panel-head">
          <div>
            <h2>Bump-out</h2>
            <p>
              {A.name} at {B.name}
            </p>
          </div>
          <button type="button" className="btn btn-quiet" onClick={onDone}>
            Done
          </button>
        </header>
        <Stepper label={`Into ${A.name}`} value={f.dA} min={0} max={MAX_DEPTH} onChange={(v) => set({ dA: v })} />
        <Stepper label={`Into ${B.name}`} value={f.dB} min={0} max={MAX_DEPTH} onChange={(v) => set({ dB: v })} />
        <Stepper label={`Along ${A.name}`} value={Math.round(f.lA)} min={Math.ceil(s.limits.lMinA)} max={Math.floor(s.limits.lMaxA)} step={2} onChange={(v) => set({ lA: v })} />
        <Stepper label={`Along ${B.name}`} value={Math.round(f.lB)} min={Math.ceil(s.limits.lMinB)} max={Math.floor(s.limits.lMaxB)} step={2} onChange={(v) => set({ lB: v })} />
        <Stepper label="Corner radius" value={Math.round(f.r)} min={2} max={Math.floor(s.limits.rMax)} onChange={(v) => set({ r: v })} />
        <p className="hint">
          A bump-out should take the parking lane, usually 7 to 8 ft, and never a travel lane. A tighter radius slows turning drivers.
        </p>
        <Finishes item={item} onChange={(p) => onChange(item.id, p as Partial<Bump>)} />
        <div className="panel-foot">
          <span>{Math.round(polyArea(s.poly))} sq ft</span>
          <button type="button" className="btn btn-danger" onClick={() => onRemove(item.id)}>
            Remove
          </button>
        </div>
      </div>
    )
  }

  if (item?.kind === 'area') {
    const o = itemOutline(site, item)
    return (
      <div className="panel">
        <header className="panel-head">
          <div>
            <h2>Reclaimed area</h2>
            <p>Drag the points to reshape it. Points snap to the curb.</p>
          </div>
          <button type="button" className="btn btn-quiet" onClick={onDone}>
            Done
          </button>
        </header>
        <Finishes item={item} onChange={(p) => onChange(item.id, p as Partial<Area>)} />
        <div className="panel-foot">
          <span>{o ? Math.round(polyArea(o.poly)) : 0} sq ft</span>
          <button type="button" className="btn btn-danger" onClick={() => onRemove(item.id)}>
            Remove
          </button>
        </div>
      </div>
    )
  }

  const routes = [...new Set(site.busStops.flatMap((b) => (b.routes ?? '').split(';')).filter(Boolean))].sort()
  const speeds = [...new Set(site.legs.map((l) => l.speed).filter((v): v is number => !!v && v > 5))].sort((a, b) => a - b)
  return (
    <div className="panel">
      <header className="panel-head">
        <div>
          <h2>{site.name}</h2>
          {site.note && <p>{site.note}</p>}
        </div>
      </header>
      <ul className="facts">
        <li>{site.control === 'signal' ? 'Traffic signal' : site.control === 'stop' ? `Stop signs on ${[...new Set(site.legs.filter((l) => l.stop).map((l) => l.name))].join(' and ') || 'the side street'}` : 'No signal or stop signs on record'}</li>
        {routes.length > 0 && <li>Bus {routes.length > 1 ? 'routes' : 'route'} {routes.join(', ')} {routes.length > 1 ? 'stop' : 'stops'} here</li>}
        {speeds.length > 0 && <li>Posted {speeds.length > 1 ? `${speeds[0]} to ${speeds[speeds.length - 1]}` : speeds[0]} mph</li>}
      </ul>
      <table className="legs">
        <caption>Crossing distance, curb to curb. Tap a street to edit its lanes.</caption>
        <tbody>
          {site.legs.map((leg) => {
            const x = crossings[leg.id]
            const from = view === 'proposed' ? x.existing : x.base
            const to = view === 'proposed' ? x.proposed : x.existing
            return (
              <tr key={leg.id} onClick={() => onLeg(leg.id)} className="leg-row">
                <th scope="row">
                  {leg.name} <small>{side(leg.dir)}</small>
                </th>
                <td>
                  {Math.abs(from - to) > 0.05 && <s>{Math.round(from)}</s>} <b>{to < 1 ? 'Closed' : `${Math.round(to)} ft`}</b>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {reclaimed > 0 && view === 'proposed' && <p className="stat">{Math.round(reclaimed).toLocaleString()} sq ft of pavement reclaimed</p>}
      <button type="button" className="btn btn-primary btn-wide" onClick={onSuggest}>
        Suggest a design
      </button>
      <p className="hint">
        {view === 'existing'
          ? 'This is the street today. Tap a + to mark a bump-out that already exists, or draw an area the city data is missing.'
          : 'Tap a street to change its lanes, a + to add a bump-out, or draw an area to reclaim pavement anywhere.'}
      </p>
    </div>
  )
}
