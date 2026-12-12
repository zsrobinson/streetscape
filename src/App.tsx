import { useEffect, useMemo, useRef, useState } from 'react'
import Canvas, { itemOutline, type Crossing, type Tool } from './Canvas'
import Panel from './Panel'
import { DEFAULT_BUMP, crossLine, crossingWidth, polyArea } from './geom'
import { readHash, useDesign } from './store'
import type { Area, Backdrop, Bump, Item, Pt, Site, SiteRef, View } from './types'

const uid = () => Math.random().toString(36).slice(2, 8)
const start = readHash()

function useNarrow() {
  const q = '(max-width: 760px)'
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

export default function App() {
  const [sites, setSites] = useState<SiteRef[]>([])
  const [slug, setSlug] = useState<string | null>(start.slug)
  const [site, setSite] = useState<Site | null>(null)
  const { design, set, checkpoint, undo, reset, canUndo } = useDesign(site?.slug ?? null, start.design)
  const [view, setView] = useState<View>('proposed')
  const [backdrop, setBackdrop] = useState<Backdrop>('photo')
  const [selected, setSelected] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [draft, setDraft] = useState<Pt[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const narrow = useNarrow()
  const dock = useRef<HTMLElement>(null)
  const [dockH, setDockH] = useState(210)
  useEffect(() => {
    const el = dock.current
    if (!el) return
    const ro = new ResizeObserver(() => setDockH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [site])

  useEffect(() => {
    fetch('/data/index.json')
      .then((r) => r.json())
      .then((list: SiteRef[]) => {
        setSites(list)
        setSlug((s) => (s && list.some((x) => x.slug === s) ? s : list[0].slug))
      })
  }, [])

  useEffect(() => {
    if (!slug) return
    let live = true
    fetch(`/data/${slug}.json`)
      .then((r) => r.json())
      .then((s: Site) => live && setSite(s))
    return () => {
      live = false
    }
  }, [slug])

  const pickSite = (next: string) => {
    if (next === slug) return
    reset({ items: [] })
    setSelected(null)
    setDraft([])
    setTool('select')
    setSite(null)
    setSlug(next)
  }

  const flash = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2200)
  }

  const addBump = (corner: number) => {
    const item: Bump = { kind: 'bump', id: uid(), corner, ...DEFAULT_BUMP, finish: 'paint', color: 0, built: view === 'existing' }
    set((d) => ({ items: [...d.items, item] }))
    setSelected(item.id)
  }

  const finishDraft = () => {
    if (draft.length >= 3) {
      const item: Area = { kind: 'area', id: uid(), pts: draft, finish: 'paint', color: 1, built: view === 'existing' }
      set((d) => ({ items: [...d.items, item] }))
      setSelected(item.id)
    }
    setDraft([])
    setTool('select')
  }

  const change = (id: string, patch: Partial<Bump> | Partial<Area>) =>
    set((d) => ({ items: d.items.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)) }))

  const remove = (id: string) => {
    set((d) => ({ items: d.items.filter((it) => it.id !== id) }))
    setSelected(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea')) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault()
        undo()
      } else if (e.key === 'Escape') {
        if (tool === 'draw') {
          setDraft([])
          setTool('select')
        } else setSelected(null)
      } else if (e.key === 'Enter' && tool === 'draw') finishDraft()
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) remove(selected)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const lines = useMemo(() => (site ? site.legs.map((leg) => crossLine(site, leg)) : []), [site])
  const crossings: Crossing[] = useMemo(() => {
    if (!site) return []
    const outline = (it: Item) => itemOutline(site, it)?.poly
    const built = design.items.filter((it) => it.built).map(outline).filter(Boolean) as Pt[][]
    const all = design.items.map(outline).filter(Boolean) as Pt[][]
    return site.legs.map((leg, i) => {
      const line = lines[i]
      if (!line) return { base: leg.width, existing: leg.width, proposed: leg.width }
      return { base: line.hi - line.lo, existing: crossingWidth(line, built), proposed: crossingWidth(line, all) }
    })
  }, [site, design, lines])

  const reclaimed = useMemo(() => {
    if (!site) return 0
    return design.items.filter((it) => !it.built).reduce((sum, it) => sum + polyArea(itemOutline(site, it)?.poly ?? []), 0)
  }, [site, design])

  const visibleSel = design.items.find((it) => it.id === selected && (view === 'proposed' || it.built)) ?? null
  const pad = narrow ? { t: 104, r: 0, b: dockH, l: 0 } : { t: 64, r: 356, b: 0, l: 0 }

  const tools = (
    <>
      <button
        type="button"
        className={`btn ${tool === 'draw' ? 'btn-on' : ''}`}
        aria-pressed={tool === 'draw'}
        onClick={() => {
          setDraft([])
          setSelected(null)
          setTool(tool === 'draw' ? 'select' : 'draw')
        }}
      >
        Draw area
      </button>
      <button type="button" className="btn" disabled={!canUndo} onClick={undo}>
        Undo
      </button>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => navigator.clipboard?.writeText(location.href).then(() => flash('Link copied'), () => flash('Copy the address from your browser'))}
      >
        Copy link
      </button>
    </>
  )

  return (
    <div className="app">
      {site ? (
        <Canvas
          site={site}
          design={design}
          set={set}
          checkpoint={checkpoint}
          view={view}
          backdrop={backdrop}
          selected={visibleSel?.id ?? null}
          onSelect={setSelected}
          onAddBump={addBump}
          tool={tool}
          draft={draft}
          setDraft={setDraft}
          onFinishDraft={finishDraft}
          crossings={crossings}
          pad={pad}
          narrow={narrow}
        />
      ) : (
        <div className="loading">Loading the intersection</div>
      )}

      <header className="bar">
        <div className="bar-group">
          <span className="brand">Streetscape</span>
          <select className="site-select" aria-label="Intersection" value={slug ?? ''} onChange={(e) => pickSite(e.target.value)}>
            {sites.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="bar-group">
          <div className="seg" role="radiogroup" aria-label="View">
            <button type="button" role="radio" aria-checked={view === 'existing'} onClick={() => setView('existing')}>
              Today
            </button>
            <button type="button" role="radio" aria-checked={view === 'proposed'} onClick={() => setView('proposed')}>
              Proposed
            </button>
          </div>
          <div className="seg" role="radiogroup" aria-label="Backdrop">
            <button type="button" role="radio" aria-checked={backdrop === 'photo'} onClick={() => setBackdrop('photo')}>
              Photo
            </button>
            <button type="button" role="radio" aria-checked={backdrop === 'plan'} onClick={() => setBackdrop('plan')}>
              Plan
            </button>
          </div>
          {!narrow && tools}
        </div>
      </header>

      {tool === 'draw' && (
        <div className="draw-bar" style={{ top: pad.t + 10 }}>
          <span>{draft.length < 3 ? 'Tap along the curb to outline the area.' : 'Tap the first point, or Finish, to close the shape.'}</span>
          <button type="button" className="btn btn-primary" disabled={draft.length < 3} onClick={finishDraft}>
            Finish
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDraft([])
              setTool('select')
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {site && (
        <aside className="dock" ref={dock}>
          <Panel
            site={site}
            view={view}
            item={visibleSel}
            crossings={crossings}
            reclaimed={reclaimed}
            onChange={change}
            onRemove={remove}
            onDone={() => setSelected(null)}
          />
          <p className="credit">Aerial photo: State of Maryland, MD iMAP, 2025. Curbs: City of Baltimore.</p>
        </aside>
      )}

      {narrow && site && tool === 'select' && (
        <div className="tools-float" style={{ bottom: dockH + 10 }}>
          {tools}
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
