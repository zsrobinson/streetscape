import { useEffect, useMemo, useRef, useState } from 'react'
import Canvas, { itemOutline, type Crossing, type Tool } from './Canvas'
import Panel from './Panel'
import LegPanel from './LegPanel'
import { legView } from './lanes'
import { DEFAULT_BUMP, crossLine, crossingWidth, dot, polyArea, sub } from './geom'
import { readHash, useDesign } from './store'
import type { Area, Backdrop, Bump, Item, LegState, OwnPhoto, Pt, Site, SiteRef, View } from './types'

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
  const [own, setOwn] = useState<OwnPhoto | null>(null)
  const [aligning, setAligning] = useState(false)
  const pickPhoto = (file: File | undefined) => {
    if (!file) return
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      setOwn({ url, aspect: img.naturalWidth / img.naturalHeight, x: 0, y: 0, w: 260, rot: 0, opacity: 0.65 })
      setBackdrop('photo')
      setAligning(true)
      setSelected(null)
    }
    img.src = url
  }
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

  // start from the corrections already known for this place, unless the link carries a design
  const seeded = useRef<string | null>(start.design.items.length || start.design.today || start.design.plan ? start.slug : null)
  useEffect(() => {
    if (!site || seeded.current === site.slug) return
    seeded.current = site.slug
    if (site.seed?.length) reset({ items: site.seed })
  }, [site, reset])

  const pickSite = (next: string) => {
    if (next === slug) return
    reset({ items: [] })
    setSelected(null)
    setDraft([])
    setTool('select')
    setOwn(null)
    setAligning(false)
    setSite(null)
    setSlug(next)
  }

  const flash = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2200)
  }

  const addBump = (corner: number) => {
    // a bump-out takes the parking lane, so start each side at that lane's width (or nothing where there is none)
    const c = site!.corners[corner]
    const depth = (legId: number) => {
      const line = lines[legId]
      if (!line) return DEFAULT_BUMP.dA
      const strips = legView(site!.legs[legId], line.hi - line.lo, design, view).strips
      const s = dot(sub(c.pi!, line.c), line.n) > 0 ? strips[strips.length - 1] : strips[0]
      return s?.k === 'parking' ? Math.min(8, s.w) : 0
    }
    const dA = depth(c.legA)
    const dB = depth(c.legB)
    const item: Bump = { kind: 'bump', id: uid(), corner, ...DEFAULT_BUMP, dA, dB, r: dA + dB === 0 ? 5 : DEFAULT_BUMP.r, finish: 'paint', color: 0, built: view === 'existing' }
    set((d) => ({ ...d, items: [...d.items, item] }))
    setSelected(item.id)
  }

  const finishDraft = () => {
    if (draft.length >= 3) {
      const item: Area = { kind: 'area', id: uid(), pts: draft, finish: 'paint', color: 1, built: view === 'existing' }
      set((d) => ({ ...d, items: [...d.items, item] }))
      setSelected(item.id)
    }
    setDraft([])
    setTool('select')
  }

  const change = (id: string, patch: Partial<Bump> | Partial<Area>) =>
    set((d) => ({ ...d, items: d.items.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)) }))

  const remove = (id: string) => {
    set((d) => ({ ...d, items: d.items.filter((it) => it.id !== id) }))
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

  const selLeg = selected?.startsWith('leg:') && site ? site.legs[Number(selected.slice(4))] ?? null : null
  const legKey = view === 'existing' ? 'today' : 'plan'
  const setLeg = (id: number, p: LegState) => set((d) => ({ ...d, [legKey]: { ...d[legKey], [id]: { ...d[legKey]?.[id], ...p } } }))
  const resetLeg = (id: number) =>
    set((d) => {
      const next = { ...d[legKey] }
      delete next[id]
      return { ...d, [legKey]: next }
    })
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
          selected={selLeg ? selected : (visibleSel?.id ?? null)}
          onSelect={setSelected}
          onAddBump={addBump}
          tool={tool}
          draft={draft}
          setDraft={setDraft}
          onFinishDraft={finishDraft}
          crossings={crossings}
          lines={lines}
          own={own}
          aligning={aligning}
          onOwn={(p) => setOwn((o) => (o ? { ...o, ...p } : o))}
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
          {selLeg && lines[selLeg.id] ? (
            <LegPanel
              key={`${selLeg.id}:${view}`}
              leg={selLeg}
              width={lines[selLeg.id]!.hi - lines[selLeg.id]!.lo}
              view={view}
              lv={legView(selLeg, lines[selLeg.id]!.hi - lines[selLeg.id]!.lo, design, view)}
              onChange={(p) => setLeg(selLeg.id, p)}
              onReset={() => resetLeg(selLeg.id)}
              onDone={() => setSelected(null)}
            />
          ) : (
          <Panel
            site={site}
            view={view}
            item={visibleSel}
            crossings={crossings}
            reclaimed={reclaimed}
            onChange={change}
            onRemove={remove}
            onDone={() => setSelected(null)}
            onLeg={(id) => setSelected(`leg:${id}`)}
          />
          )}
          <div className="own-row">
            <label className="btn">
              {own ? 'Replace your photo' : 'Use your own photo'}
              <input type="file" accept="image/*" hidden onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            {own && !aligning && (
              <button type="button" className="btn btn-quiet" onClick={() => { setBackdrop('photo'); setAligning(true) }}>
                Line it up again
              </button>
            )}
          </div>
          <p className="credit">Aerial photo: State of Maryland, MD iMAP, 2025. Curbs: City of Baltimore. Lanes, signals and bus stops: © OpenStreetMap contributors.</p>
        </aside>
      )}

      {aligning && own && (
        <div className="align-bar" style={{ top: pad.t + 10 }}>
          <strong>Line up your photo</strong>
          <span>Drag it into place, then match the size and angle to the curb lines.</span>
          <label>
            Size
            <input type="range" min={60} max={900} step={1} value={own.w} onChange={(e) => setOwn({ ...own, w: Number(e.target.value) })} />
          </label>
          <label>
            Angle
            <input type="range" min={-180} max={180} step={0.25} value={own.rot} onChange={(e) => setOwn({ ...own, rot: Number(e.target.value) })} />
          </label>
          <label>
            See-through
            <input type="range" min={0.2} max={1} step={0.05} value={own.opacity} onChange={(e) => setOwn({ ...own, opacity: Number(e.target.value) })} />
          </label>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => { setOwn({ ...own, opacity: 1 }); setAligning(false) }}>
              Done
            </button>
            <button type="button" className="btn" onClick={() => { setOwn(null); setAligning(false) }}>
              Remove photo
            </button>
          </div>
        </div>
      )}

      {narrow && site && tool === 'select' && !aligning && (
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
