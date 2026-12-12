import type { Crosswalk, Leg, LegState, Strip, StripKind, View } from './types'
import { DIET_LIMIT, KINDS, fitDrive, hasDir, kind, suggestStrips, total, type LegView } from './lanes'

interface Props {
  leg: Leg
  width: number
  view: View
  lv: LegView
  sel: number
  onSel: (i: number) => void
  onChange: (patch: LegState) => void
  onReset: () => void
  onDone: () => void
}

const DIRS: { id: NonNullable<Strip['d']>; label: string; glyph: string }[] = [
  { id: 'in', label: 'Toward the intersection', glyph: '↓' },
  { id: 'out', label: 'Away from it', glyph: '↑' },
  { id: 'both', label: 'Both ways', glyph: '↕' },
]
const XW: { id: Crosswalk; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'lines', label: 'Two lines' },
  { id: 'ladder', label: 'High-visibility' },
]
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

export function sideName(dir: [number, number]) {
  const names = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast']
  return `${names[(Math.round((Math.atan2(dir[1], dir[0]) / Math.PI) * 4) + 8) % 8]} leg`
}

export default function LegPanel({ leg, width, view, lv, sel, onSel: setSel, onChange, onReset, onDone }: Props) {
  const strips = lv.strips
  const i = Math.min(sel, strips.length - 1)
  const cur = strips[i] as Strip | undefined
  const sum = total(strips)
  const off = Math.round((sum - width) * 10) / 10
  const set = (next: Strip[]) => onChange({ strips: next })
  const patch = (p: Partial<Strip>) => set(strips.map((s, j) => (j === i ? { ...s, ...p } : s)))
  const move = (by: number) => {
    const j = i + by
    if (j < 0 || j >= strips.length) return
    const next = [...strips]
    ;[next[i], next[j]] = [next[j], next[i]]
    set(next)
    setSel(j)
  }
  const setKind = (k: StripKind) => {
    const meta = kind(k)
    const d = hasDir(k) ? (cur?.d ?? leg.flow ?? (i < strips.length / 2 ? 'in' : 'out')) : undefined
    patch({ k, w: cur && cur.w >= meta.min && cur.w <= meta.max ? cur.w : meta.ideal, d })
  }
  const meta = cur ? kind(cur.k) : null
  const suggested = suggestStrips(leg, strips, width)

  return (
    <div className="panel">
      <header className="panel-head">
        <div>
          <h2>{leg.name}</h2>
          <p>
            {sideName(leg.dir)}, {fmt(Math.round(width * 2) / 2)} ft curb to curb{view === 'existing' ? ', as it is today' : ', proposed'}
          </p>
        </div>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Done
        </button>
      </header>

      {leg.aadt && (
        <p className="fact">
          About {(Math.round(leg.aadt.n / 100) * 100).toLocaleString()} vehicles a day{leg.aadt.cls ? `, ${leg.aadt.cls.toLowerCase()}` : ''}.
          {!leg.flow && strips.filter((s) => s.k === 'drive').length === 4 && leg.aadt.n <= DIET_LIMIT && ' Four-lane streets this quiet usually work with three.'}
        </p>
      )}
      {strips.length === 0 ? (
        <p className="hint">This leg is closed to traffic. Add a lane to reopen it.</p>
      ) : (
        <>
          <div className="stripbar" role="listbox" aria-label="Lanes, left to right looking away from the intersection">
            {strips.map((s, j) => (
              <button
                key={j}
                type="button"
                role="option"
                aria-selected={j === i}
                className={`sb sb-${s.k}`}
                style={{ flexGrow: s.w, flexBasis: 0 }}
                onClick={() => setSel(j)}
                title={`${kind(s.k).label}, ${fmt(s.w)} ft`}
              >
                <span>{hasDir(s.k) && s.d ? DIRS.find((d) => d.id === s.d)!.glyph : ''}{kind(s.k).short && ` ${kind(s.k).short}`}</span>
                <small>{fmt(s.w)}</small>
              </button>
            ))}
          </div>
          <p className="caption">
            Left to right, looking away from the intersection. Drag the handles on the map to resize{leg.paint?.length ? '; they settle onto paint found in the photo, marked in blue and yellow' : ''}.
          </p>
        </>
      )}

      {Math.abs(off) >= 0.5 && strips.length > 0 && (
        <div className="balance">
          <span>
            Lanes add up to {fmt(sum)} ft, {fmt(Math.abs(off))} ft {off > 0 ? 'more' : 'less'} than the street.
          </span>
          <button type="button" className="btn" onClick={() => set(fitDrive(strips, width))}>
            Fit travel lanes
          </button>
        </div>
      )}

      {cur && meta && (
        <div className="strip-edit">
          <div className="chips" role="radiogroup" aria-label="Lane type">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={cur.k === k.id} onClick={() => setKind(k.id)}>
                {k.label}
              </button>
            ))}
          </div>
          <div className="row">
            <span className="row-label">Width</span>
            <div className="stepper">
              <button type="button" aria-label="Narrower" disabled={cur.w <= 1} onClick={() => patch({ w: Math.max(1, cur.w - 0.5) })}>
                −
              </button>
              <output>
                {fmt(cur.w)} <small>ft</small>
              </output>
              <button type="button" aria-label="Wider" disabled={cur.w >= 40} onClick={() => patch({ w: cur.w + 0.5 })}>
                +
              </button>
            </div>
          </div>
          {hasDir(cur.k) && (
            <div className="seg seg-full" role="radiogroup" aria-label="Direction">
              {DIRS.filter((d) => d.id !== 'both' || cur.k === 'turn' || cur.k === 'bike').map((d) => (
                <button key={d.id} type="button" role="radio" aria-checked={cur.d === d.id} onClick={() => patch({ d: d.id })}>
                  {d.glyph} {d.id === 'in' ? 'Toward' : d.id === 'out' ? 'Away' : 'Both'}
                </button>
              ))}
            </div>
          )}
          <p className={`hint ${cur.w < meta.min || (cur.k === 'drive' && cur.w > meta.max + 0.5) ? 'hint-warn' : ''}`}>
            {cur.w < meta.min ? `Under the ${meta.min} ft minimum. ` : cur.k === 'drive' && cur.w > meta.max + 0.5 ? `Wider than a travel lane needs. ` : ''}
            {meta.hint}
          </p>
          <div className="row">
            <div className="btn-row">
              <button type="button" className="btn" disabled={i === 0} onClick={() => move(-1)}>
                Move left
              </button>
              <button type="button" className="btn" disabled={i === strips.length - 1} onClick={() => move(1)}>
                Move right
              </button>
            </div>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                set(strips.filter((_, j) => j !== i))
                setSel(Math.max(0, i - 1))
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      <div className="row row-wrap">
        <button
          type="button"
          className="btn"
          onClick={() => {
            const d = cur?.d ?? leg.flow ?? 'out'
            const next = [...strips]
            next.splice(i + 1, 0, { k: 'drive', w: 10, d: d === 'both' ? 'out' : d })
            set(next)
            setSel(strips.length ? i + 1 : 0)
          }}
        >
          Add a lane
        </button>
        {view === 'proposed' && suggested && (
          <button type="button" className="btn" onClick={() => set(suggested)}>
            Suggest lanes
          </button>
        )}
        {lv.edited && (
          <button type="button" className="btn btn-quiet" onClick={onReset}>
            {view === 'proposed' ? 'Reset to today' : 'Reset to first guess'}
          </button>
        )}
      </div>

      <div className="row row-stack">
        <span className="row-label">Crosswalk</span>
        <div className="seg seg-full" role="radiogroup" aria-label="Crosswalk">
          {XW.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={lv.xw === x.id} onClick={() => onChange({ xw: x.id })}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      {view === 'existing' && !lv.edited && !leg.strips && (
        <p className="hint">These lanes are a first guess from OpenStreetMap and typical widths. Check them against the photo and fix what is off.</p>
      )}
    </div>
  )
}
