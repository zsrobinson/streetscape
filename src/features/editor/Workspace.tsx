import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera as CameraIcon, ChevronLeft, CircleHelp, Copy, Image as ImageIcon, Lasso, Map as MapIcon, Maximize, Minus, MoreHorizontal, Plus, Printer, Redo2, RotateCcw, Share, SquareSplitHorizontal, Undo2, X } from 'lucide-react'
import type { Area, Backdrop, Bump, Item, LegState, OwnPhoto, Pt, Site, View } from '@/lib/types'
import { curbBetween, round1 } from '@/lib/geom'
import { legView, moveStrip, removeStrip, setWidth } from '@/lib/lanes'
import { go } from '@/lib/route'
import { isEmpty, keep, recall, sameDesign } from '@/lib/store'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Camera } from './canvas/camera'
import { useCamera } from './canvas/camera'
import { ItemBar, LaneBar } from './canvas/ContextBar'
import { Labels } from './canvas/Labels'
import { snapper } from './canvas/snap'
import Stage from './canvas/Stage'
import { AreaHandles, BumpHandles, LaneHandles, WalkHandles } from './canvas/Tools'
import { fitCam, focusCam } from './canvas/view'
import { makeFrame } from './model/frame'
import { bumpDepth, cornerSide, newBump } from './model/items'
import { shown, stats } from './model/metrics'
import type { Sel } from './model/hit'
import { flipped } from './model/names'
import { suggest, type Goal, type Outcome } from './model/suggest'
import { AlignPanel } from './panels/AlignPanel'
import { BottomSheet } from './panels/BottomSheet'
import { snapHeight, type Snap } from './panels/snap'
import { AreaPanel, BumpPanel } from './panels/ItemPanel'
import { Overview } from './panels/Overview'
import { Tip } from './panels/parts'
import { say } from './panels/say'
import { StreetPanel } from './panels/StreetPanel'
import { WalkPanel } from './panels/WalkPanel'
import { linkTo, useDesign } from './useDesign'

const PrintSheet = lazy(() => import('./share/Sheet'))

const uid = () => Math.random().toString(36).slice(2, 8)
const PANEL = 392

function useMedia(q: string) {
  const [on, setOn] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const f = () => setOn(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [q])
  return on
}

const island = 'rounded-2xl bg-background/95 shadow-md ring-1 ring-foreground/8 backdrop-blur-sm'

export default function Workspace({ site }: { site: Site }) {
  const D = useDesign(site)
  const { design, set, checkpoint, undo, redo } = D
  const wide = useMedia('(min-width: 1024px)')
  const [camera] = useState(() => new Camera())
  const [chosen, setChosen] = useState<View>('proposed')
  const [peek, setPeek] = useState(false)
  const view: View = peek ? 'existing' : chosen
  const [compare, setCompare] = useState(false)
  const [backdrop, setBackdrop] = useState<Backdrop>('photo')
  const [sel, setSel] = useState<Sel | null>(null)
  const [drawing, setDrawing] = useState<Pt[] | null>(null)
  const [aim, setAim] = useState<number | null>(null)
  const [marking, setMarking] = useState(false)
  const [own, setOwn] = useState<OwnPhoto | null>(null)
  const [aligning, setAligning] = useState(false)
  const [told, setTold] = useState<Outcome | null>(null)
  const [printing, setPrinting] = useState(false)
  const [help, setHelp] = useState(false)
  const [snap, setSnap] = useState<Snap>('mid')
  const [hint, setHint] = useState(() => !recall('hinted'))
  const file = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState('')

  const vh = window.innerHeight
  const pad = useMemo(
    // the sheet at full height covers the map anyway, so frame for the middle stop
    () => (wide ? { t: 60, r: PANEL + 12, b: 56, l: 0 } : { t: 124, r: 56, b: snapHeight(snap === 'high' ? 'mid' : snap, vh), l: 0 }),
    [wide, snap, vh],
  )

  const S = useMemo(() => stats(site, design), [site, design])
  const items = useMemo(() => shown(design, view), [design, view])
  const item = sel?.t === 'item' ? items.find((it) => it.id === sel.id) : undefined
  const leg = sel && sel.t !== 'item' ? site.legs[sel.id] : undefined
  const legNow = leg && legView(leg, design, view)
  const legToday = leg && legView(leg, design, 'existing')
  const strip = sel?.t === 'leg' && legNow && sel.strip != null && sel.strip < legNow.strips.length ? sel.strip : null
  const snapTo = useMemo(() => snapper(site, items, camera, item?.id), [site, items, camera, item?.id])

  // ---------- moving the view to what is being worked on, and back ----------
  const home = useRef<{ cam: Camera['cam'] | null; at: Camera['cam'] } | null>(null)
  const pick = useCallback(
    (next: Sel | null) => {
      setSel(next)
      setHint(false)
      if (next) keep('hinted', '1')
      if (!next) {
        const h = home.current
        home.current = null
        // step back out, unless the person has moved the view since
        if (h && Math.abs(camera.cam.k - h.at.k) < 1e-3 && Math.abs(camera.cam.tx - h.at.tx) < 1) {
          camera.claim(!!h.cam)
          camera.glide(h.cam ?? fitCam(camera, site.legs.map((l) => makeFrame(l))), 320)
        }
        return
      }
      if (next.t === 'item') return
      const f = makeFrame(site.legs[next.id], legView(site.legs[next.id], design, view).cross)
      const to = focusCam(camera, f, next.t === 'walk' ? 'walk' : 'lanes')
      if (!to) return
      home.current = { cam: home.current ? home.current.cam : camera.touched ? camera.cam : null, at: to }
      camera.claim(true)
      camera.glide(to, 380)
    },
    [camera, site, design, view],
  )
  const open = (next: Sel | null) => {
    pick(next)
    if (!wide && next && snap === 'low') setSnap('mid')
  }
  const fitView = () => {
    home.current = null
    camera.claim(false)
    camera.glide(fitCam(camera, site.legs.map((l) => makeFrame(l))), 320)
  }

  const show = (v: View | 'compare') => {
    setCompare(v === 'compare')
    if (v === 'compare') {
      setSel(null)
      setDrawing(null)
      if (!camera.touched || home.current) fitView()
    } else if (v !== chosen) {
      setChosen(v)
      setMarking(false)
      if (sel?.t === 'item') setSel(null)
    }
  }

  // ---------- changes ----------
  const layer = view === 'existing' ? 'today' : 'plan'
  const setLeg = (id: number) => (p: LegState, how?: 'record' | 'live') => set((d) => ({ ...d, [layer]: { ...d[layer], [id]: { ...d[layer]?.[id], ...p } } }), how)
  const resetLeg = (id: number) =>
    set((d) => {
      const next = { ...d[layer] }
      delete next[id]
      return { ...d, [layer]: next }
    })
  const patchItem = (id: string) => (p: Partial<Bump> | Partial<Area>, how?: 'record' | 'live') =>
    set((d) => ({ ...d, items: d.items.map((it) => (it.id === id ? ({ ...it, ...p, auto: undefined } as Item) : it)) }), how)
  const removeItem = (id: string) => {
    set((d) => ({ ...d, items: d.items.filter((it) => it.id !== id) }))
    setSel(null)
  }
  const bumpAt = useCallback(
    (corner: number): Bump => {
      const c = site.corners[corner]
      const depth = (id: number) => {
        const v = legView(site.legs[id], design, view)
        return bumpDepth(v.strips, cornerSide(site, corner, makeFrame(site.legs[id], v.cross)))
      }
      return newBump(corner, { dA: depth(c.legA), dB: depth(c.legB) }, { id: uid(), built: view === 'existing' })
    },
    [site, design, view],
  )
  const addBump = (corner: number) => {
    const b = bumpAt(corner)
    setAim(null)
    set((d) => ({ ...d, items: [...d.items.filter((it) => !(it.kind === 'bump' && it.corner === corner)), b] }))
    open({ t: 'item', id: b.id })
    if (b.dA + b.dB === 0) say('There is no parking lane here to take, so this only tightens the corner')
  }
  const finishDraw = () => {
    if (drawing && drawing.length >= 3) {
      const tail = curbBetween(site.curbs, drawing[drawing.length - 1], drawing[0]) ?? []
      const a: Area = { kind: 'area', id: uid(), pts: [...drawing, ...tail], finish: 'paint', color: 1, built: view === 'existing' }
      set((d) => ({ ...d, items: [...d.items, a] }))
      setSel({ t: 'item', id: a.id })
      if (!wide) setSnap('mid')
    }
    setDrawing(null)
  }
  const startDraw = () => {
    setSel(null)
    setCompare(false)
    setDrawing([])
    if (!wide) setSnap('low')
  }
  const runSuggest = (goal: Goal) => {
    const out = suggest(site, design, goal)
    if (out.empty) return say('This intersection already has everything we would suggest')
    set(out.design)
    setTold(out)
    setChosen('proposed')
    setCompare(false)
    setSel(null)
    setHint(false)
    keep('hinted', '1')
  }
  // the explanation stands only while the drawing is what it explains
  const explained = told && told.design === design ? told : null

  // ---------- opening messages ----------
  const greeted = useRef(false)
  useEffect(() => {
    if (!D.opened || greeted.current) return
    greeted.current = true
    if (D.opened === 'restored') say('Picked up where you left off', { label: 'Start fresh', onClick: () => set(D.base) })
    if (D.opened === 'bad-link') say('That link was cut short, so its design could not be opened')
    if (D.mine) say('Opened from a link. Your own sketch here is kept until you change something.', { label: 'Open mine', onClick: () => set(D.mine!) })
  }, [D.opened, D.mine, D.base, set])

  // opening a place says so to a screen reader, and Tab starts from there
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
  }, [site])

  useEffect(() => {
    const was = document.title
    document.title = `${site.name} | Streetscape`
    return () => {
      document.title = was
    }
  }, [site])

  const warned = useRef(false)
  const onTrouble = useCallback(
    (bad: boolean) => {
      if (!bad || warned.current) return
      warned.current = true
      say('The aerial photo is not loading right now', { label: 'Use the plan', onClick: () => setBackdrop('plan') })
    },
    [],
  )

  const pickPhoto = (f: File | undefined) => {
    if (!f) return
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => {
      setOwn({ url, aspect: img.naturalWidth / img.naturalHeight, x: 0, y: 0, w: 260, rot: 0, opacity: 0.6 })
      setBackdrop('photo')
      setCompare(false)
      setSel(null)
      setAligning(true)
    }
    img.onerror = () => say('That file could not be read as a picture')
    img.src = url
  }

  // ---------- sharing ----------
  const copy = async () => {
    // Safari only allows copying inside the tap itself, so hand it the promise
    try {
      const text = linkTo(site, design)
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
      else await navigator.clipboard.writeText(await text)
      say('Link copied. The whole design is in it.')
    } catch {
      say('Copy the address from your browser to share this design')
    }
  }
  const share = async () => {
    try {
      await navigator.share({ title: site.name, text: `A safer ${site.name}`, url: await linkTo(site, design) })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') void copy()
    }
  }
  const [saving, setSaving] = useState(false)
  const picture = async () => {
    setSaving(true)
    try {
      const { poster } = await import('./share/render')
      const blob = await poster(site, design, view, backdrop, await linkTo(site, design))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${site.slug}-${view === 'existing' ? 'today' : 'proposed'}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      say('Picture saved')
    } catch {
      say('The picture could not be made. Try again in a moment.')
    }
    setSaving(false)
  }
  const print = async () => {
    setLink(await linkTo(site, design))
    setPrinting(true)
  }

  // ---------- keyboard ----------
  const held = useRef(0)
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e) => {
      const t = e.target as HTMLElement
      if (printing || t.closest('input, textarea, [role=slider], [role=menu], [role=dialog]')) return
      const mod = e.metaKey || e.ctrlKey
      const done = () => e.preventDefault()
      if (mod && e.key.toLowerCase() === 'z') return done(), e.shiftKey ? redo() : undo()
      if (mod && e.key.toLowerCase() === 'y') return done(), redo()
      if (mod || e.altKey) return
      const k = e.key
      if (drawing) {
        if (k === 'Enter') return done(), finishDraw()
        if (k === 'Backspace') return done(), setDrawing(drawing.slice(0, -1))
        if (k === 'Escape') return setDrawing(null)
      }
      if (k === '+' || k === '=') return camera.zoomBy(1.4)
      if (k === '-' || k === '_') return camera.zoomBy(1 / 1.4)
      if (k === '0') return fitView()
      if (k === '?') return setHelp(true)
      if (k === 'Escape') return compare ? setCompare(false) : strip != null && leg ? setSel({ t: 'leg', id: leg.id, strip: null }) : pick(null)
      const low = k.toLowerCase()
      if (low === 't' && !e.repeat) {
        held.current = e.timeStamp
        return setPeek(chosen === 'proposed' && !compare)
      }
      if (low === 'p') return setBackdrop((b) => (b === 'photo' ? 'plan' : 'photo'))
      if (low === 'c') return show(compare ? 'proposed' : 'compare')
      if (low === 'd') return startDraw()
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k]
      if (k === 'Delete' || k === 'Backspace') {
        if (item) return done(), removeItem(item.id)
        if (leg && legNow && strip != null) {
          done()
          const r = removeStrip(legNow.strips, strip)
          if (!r.ok) return say(r.why)
          setLeg(leg.id)({ strips: r.strips })
          return setSel({ t: 'leg', id: leg.id, strip: null })
        }
        if (sel?.t === 'walk' && legNow?.xw !== 'none') return done(), setLeg(sel.id)({ xw: 'none' })
      }
      if (!arrow) return
      const [dx, dy] = arrow
      if (item?.kind === 'bump') {
        done()
        const grow = (v: number, by: number) => Math.max(0, Math.min(14, Math.round((v + by) * 2) / 2))
        // only the sides that reach out at all
        if (dy) patchItem(item.id)({ ...(item.dA ? { dA: grow(item.dA, dy / 2) } : {}), ...(item.dB ? { dB: grow(item.dB, dy / 2) } : {}) })
        else patchItem(item.id)({ lA: item.lA + dx, lB: item.lB + dx })
      } else if (item?.kind === 'area') {
        done()
        const by = e.shiftKey ? 5 : 1
        patchItem(item.id)({ pts: item.pts.map((q) => [round1(q[0] + dx * by), round1(q[1] - dy * by)] as Pt) })
      } else if (leg && legNow && strip != null) {
        done()
        const { strips } = legNow
        if (dy) {
          const r = setWidth(strips, strip, strips[strip].w + dy / 2)
          if (!r.ok) return say(r.why)
          return setLeg(leg.id)({ strips: r.strips })
        }
        const to = strip + (flipped(leg) ? -dx : dx)
        if (to < 0 || to >= strips.length) return
        if (e.shiftKey) setLeg(leg.id)({ strips: moveStrip(strips, strip, to) })
        setSel({ t: 'leg', id: leg.id, strip: to })
      } else {
        done()
        camera.panBy(-dx * 60, dy * 60)
      }
    }
  })
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current(e)
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 't' || !held.current) return
      // a quick tap switches views for good, holding only peeks
      const quick = e.timeStamp - held.current < 260
      held.current = 0
      setPeek(false)
      if (quick) setChosen((v) => (v === 'proposed' ? 'existing' : 'proposed'))
    }
    const away = () => setPeek(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', away)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', away)
    }
  }, [])

  // ---------- what the panel shows ----------
  const back = () => pick(null)
  const panel =
    aligning && own ? (
      <AlignPanel own={own} onOwn={(p) => setOwn((o) => o && { ...o, ...p })} onDone={() => setAligning(false)} onRemove={() => { setOwn(null); setAligning(false) }} />
    ) : item?.kind === 'bump' ? (
      <BumpPanel site={site} design={design} view={view} item={item} patch={patchItem(item.id)} checkpoint={checkpoint} onRemove={() => removeItem(item.id)} onBack={back} />
    ) : item?.kind === 'area' ? (
      <AreaPanel site={site} design={design} view={view} item={item} patch={patchItem(item.id)} checkpoint={checkpoint} onRemove={() => removeItem(item.id)} onBack={back} />
    ) : leg && legNow && legToday && sel?.t === 'walk' ? (
      <WalkPanel site={site} leg={leg} view={view} now={legNow} today={legToday} stats={S.legs[leg.id]} onLeg={setLeg(leg.id)} onBack={back} onLanes={() => pick({ t: 'leg', id: leg.id, strip: null })} />
    ) : leg && legNow && legToday ? (
      <StreetPanel
        site={site}
        leg={leg}
        view={view}
        now={legNow}
        today={legToday}
        confirmed={!!design.today?.[leg.id]?.ok}
        strip={strip}
        onStrip={(i) => setSel({ t: 'leg', id: leg.id, strip: i })}
        onLeg={setLeg(leg.id)}
        onReset={() => resetLeg(leg.id)}
        checkpoint={checkpoint}
        onBack={back}
        onView={(v) => { setChosen(v); setCompare(false) }}
      />
    ) : (
      <Overview
        site={site}
        design={design}
        view={compare ? 'proposed' : view}
        stats={S}
        told={explained}
        onSuggest={runSuggest}
        onUndo={undo}
        onLeg={(id) => { setCompare(false); open({ t: 'leg', id, strip: null }) }}
        onView={show}
        onDraw={startDraw}
        onCorners={() => setMarking((m) => !m)}
        marking={marking}
        onPhoto={() => file.current?.click()}
      >
        {own && (
          <Button variant="ghost" className="-mt-2 -ml-3 self-start pointer-coarse:h-11" onClick={() => { setBackdrop('photo'); setAligning(true) }}>
            <CameraIcon /> Adjust your photo
          </Button>
        )}
      </Overview>
    )

  const canShare = typeof navigator.share === 'function'
  const fresh = isEmpty(design) || sameDesign(design, D.base)
  const more = (
    <DropdownMenuContent align="end" className="w-64">
      {!wide && canShare && <DropdownMenuItem onSelect={() => void share()} className="pointer-coarse:h-11"><Share /> Share</DropdownMenuItem>}
      {!wide && <DropdownMenuItem onSelect={() => void copy()} className="pointer-coarse:h-11"><Copy /> Copy link</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => void picture()} className="pointer-coarse:h-11"><ImageIcon /> Download picture</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void print()} className="pointer-coarse:h-11"><Printer /> Before-and-after sheet</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={fresh} onSelect={() => { set(D.base); setSel(null); say('Cleared', { label: 'Undo', onClick: undo }) }} className="pointer-coarse:h-11"><RotateCcw /> Start fresh</DropdownMenuItem>
      {wide && <DropdownMenuItem onSelect={() => setHelp(true)}><CircleHelp /> Shortcuts <Kbd className="ml-auto">?</Kbd></DropdownMenuItem>}
    </DropdownMenuContent>
  )

  const views = (
    <Segments
      label="View"
      value={compare ? 'compare' : view}
      onPick={(v) => show(v as View | 'compare')}
      options={[
        { id: 'existing', label: 'Today', tip: 'Hold T to peek at today' },
        { id: 'proposed', label: 'Proposed' },
        { id: 'compare', label: wide ? 'Compare' : <SquareSplitHorizontal className="size-4.5" />, name: 'Compare', tip: 'Slide between the two', keys: 'C' },
      ]}
    />
  )
  const backdrops = wide ? (
    <Segments label="Backdrop" value={backdrop} onPick={(v) => setBackdrop(v as Backdrop)} options={[{ id: 'photo', label: 'Photo', tip: 'Drawn over the 2025 aerial photo', keys: 'P' }, { id: 'plan', label: 'Plan', tip: 'A clean drawing', keys: 'P' }]} />
  ) : (
    <div className={cn(island, 'p-1')}>
      <Button variant="ghost" className="h-9 px-3 pointer-coarse:h-11" onClick={() => setBackdrop(backdrop === 'photo' ? 'plan' : 'photo')}>
        {backdrop === 'photo' ? <MapIcon /> : <ImageIcon />} {backdrop === 'photo' ? 'Plan' : 'Photo'}
      </Button>
    </div>
  )

  const sheetTop = snapHeight(snap === 'high' ? 'mid' : snap, vh)

  return (
    <div className="fixed inset-0 overflow-hidden" data-ready={D.opened ? '' : undefined}>
      <Stage
        site={site}
        design={design}
        set={set}
        checkpoint={checkpoint}
        camera={camera}
        view={aligning ? 'existing' : view}
        backdrop={backdrop}
        compare={compare}
        sel={item || leg ? sel : null}
        onSel={open}
        draft={drawing && { pts: drawing, set: setDrawing, finish: finishDraw }}
        ghost={aim != null ? bumpAt(aim) : null}
        own={own}
        aligning={aligning}
        pad={pad}
        onOwn={(p) => setOwn((o) => o && { ...o, ...p })}
        onTrouble={onTrouble}
      >
        {!drawing && !aligning && (
          <Labels site={site} design={design} view={view} camera={camera} legs={S.legs} sel={sel} onSel={open} corners={!leg && (view === 'proposed' || marking)} onCorner={addBump} onAim={setAim} small={!wide} />
        )}
        {!drawing && leg && legNow && sel?.t === 'leg' && (
          <>
            <LaneHandles leg={leg} design={design} view={view} camera={camera} strip={strip} onLeg={setLeg(leg.id)} onStrip={(i) => setSel({ t: 'leg', id: leg.id, strip: i })} checkpoint={checkpoint} />
            {wide && strip != null && <LaneBar camera={camera} frame={makeFrame(leg, legNow.cross)} leg={leg} strips={legNow.strips} i={strip} onLeg={setLeg(leg.id)} onStrip={(i) => setSel({ t: 'leg', id: leg.id, strip: i })} />}
          </>
        )}
        {!drawing && leg && sel?.t === 'walk' && <WalkHandles site={site} leg={leg} design={design} view={view} camera={camera} onLeg={setLeg(leg.id)} checkpoint={checkpoint} />}
        {!drawing && item?.kind === 'bump' && <BumpHandles site={site} item={item} camera={camera} patch={patchItem(item.id)} checkpoint={checkpoint} />}
        {!drawing && item?.kind === 'area' && <AreaHandles key={item.id} item={item} camera={camera} patch={patchItem(item.id)} checkpoint={checkpoint} snap={snapTo} />}
        {!drawing && wide && item && <ItemBar camera={camera} site={site} item={item} patch={patchItem(item.id)} onRemove={() => removeItem(item.id)} />}
      </Stage>

      {/* ---------- top ---------- */}
      <header className="pointer-events-none absolute top-0 left-0 z-30 flex items-start justify-between gap-2 p-3 pt-[max(.75rem,env(safe-area-inset-top))] *:pointer-events-auto max-lg:right-0 max-lg:flex-wrap" style={wide ? { right: PANEL + 12 } : undefined}>
        <div className={cn(island, 'flex min-w-0 items-center gap-1 p-1 pr-3.5 max-lg:w-full max-lg:pr-1')}>
          <Tip tip="Back to the map">
            <Button variant="ghost" size="icon-lg" className="pointer-coarse:size-11" aria-label="Back to the map" onClick={() => go(null)}>
              <ChevronLeft className="size-5" />
            </Button>
          </Tip>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 ref={heading} tabIndex={-1} title={site.name} className="truncate outline-none text-[15px] font-semibold tracking-tight">{site.name}</h1>
            {site.hood && <p className="truncate text-xs text-muted-foreground">{site.hood}</p>}
          </div>
          {!wide && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="lg" className="h-10 px-3.5 pointer-coarse:h-11"><Share /> Share</Button>
              </DropdownMenuTrigger>
              {more}
            </DropdownMenu>
          )}
        </div>
        {!drawing && !aligning && (
          <div className="flex shrink-0 gap-2 max-lg:w-full max-lg:justify-between">
            {views}
            {backdrops}
          </div>
        )}
      </header>

      {/* ---------- the drawing tool ---------- */}
      {drawing && (
        <div className="pointer-events-none absolute left-0 z-40 flex justify-center px-3" style={wide ? { top: 68, right: PANEL + 12 } : { top: 74, right: 0 }}>
          <div className={cn(island, 'pointer-events-auto flex max-w-lg flex-wrap items-center gap-2 p-2 pl-4 text-sm')}>
            <span className="min-w-52 flex-1 max-lg:basis-full max-lg:py-1">{drawing.length < 3 ? 'Tap each corner of the area. Two taps on a curb follow it.' : 'Tap the first point to close the shape.'}</span>
            <Button variant="ghost" className="pointer-coarse:h-11" disabled={!drawing.length} onClick={() => setDrawing(drawing.slice(0, -1))}>Undo point</Button>
            <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => setDrawing(null)}>Cancel</Button>
            <Button className="pointer-coarse:h-11" disabled={drawing.length < 3} onClick={finishDraw}>Finish</Button>
          </div>
        </div>
      )}

      {hint && view === 'proposed' && !drawing && !aligning && !compare && (D.opened === 'fresh' || D.opened === 'link') && (
        <div className="pointer-events-none absolute left-0 z-30 flex justify-center px-3" style={wide ? { bottom: 72, right: PANEL + 12 } : { bottom: sheetTop + 12, right: 60 }}>
          <div className="pointer-events-auto flex animate-in items-center gap-2 rounded-2xl bg-foreground py-2 pr-1.5 pl-4 text-sm text-background shadow-lg duration-500 fade-in-0 slide-in-from-bottom-2">
            <span>Tap a street to change its lanes, or a plus to bump out a corner.</span>
            <Button variant="ghost" size="icon" className="text-background hover:bg-white/15 hover:text-background pointer-coarse:size-11" aria-label="Got it" onClick={() => { setHint(false); keep('hinted', '1') }}><X /></Button>
          </div>
        </div>
      )}

      {/* ---------- tools ---------- */}
      {wide ? (
        <div className="pointer-events-none absolute bottom-3 left-3 z-30 flex items-end justify-between gap-3" style={{ right: PANEL + 24 }}>
          <ScaleBar camera={camera} light={backdrop === 'photo'} />
          <div className={cn(island, 'pointer-events-auto flex items-center p-1')}>
            <Tool tip="Undo" keys="⌘Z" disabled={!D.canUndo} onClick={undo}><Undo2 /></Tool>
            <Tool tip="Redo" keys="⇧⌘Z" disabled={!D.canRedo} onClick={redo}><Redo2 /></Tool>
            <span className="mx-1 h-5 w-px bg-border" />
            <Tip tip="Reclaim pavement anywhere" keys="D">
              <Button variant={drawing ? 'default' : 'ghost'} size="lg" className="px-3" onClick={() => (drawing ? setDrawing(null) : startDraw())}><Lasso /> Draw an area</Button>
            </Tip>
          </div>
          <div className={cn(island, 'pointer-events-auto flex items-center p-1')}>
            <Tool tip="Zoom out" keys="-" onClick={() => camera.zoomBy(1 / 1.4)}><Minus /></Tool>
            <Tool tip="Zoom in" keys="+" onClick={() => camera.zoomBy(1.4)}><Plus /></Tool>
            <Tool tip="Fit the intersection" keys="0" onClick={fitView}><Maximize /></Tool>
          </div>
        </div>
      ) : (
        <div className="absolute right-3 z-30 flex flex-col gap-2 transition-[bottom] duration-300" style={{ bottom: sheetTop + 12 }}>
          <div className={cn(island, 'flex flex-col p-0.5')}>
            {(D.canUndo || D.canRedo) && <Tool tip="Undo" disabled={!D.canUndo} onClick={undo}><Undo2 /></Tool>}
            {D.canRedo && <Tool tip="Redo" onClick={redo}><Redo2 /></Tool>}
            <Tool tip="Draw an area" on={!!drawing} onClick={() => (drawing ? setDrawing(null) : startDraw())}><Lasso /></Tool>
            <Tool tip="Fit the intersection" onClick={fitView}><Maximize /></Tool>
          </div>
        </div>
      )}

      {/* ---------- the panel ---------- */}
      {wide ? (
        <aside aria-label="Design panel" className="absolute top-3 right-3 bottom-3 z-40 flex flex-col overflow-hidden rounded-3xl bg-background shadow-xl ring-1 ring-foreground/8" style={{ width: PANEL - 12 }}>
          <div key={item ? item.id : leg ? `${sel!.t}${leg.id}` : 'all'} className="min-h-0 flex-1 [scrollbar-width:thin] overflow-y-auto overscroll-contain p-5 animate-in duration-200 fade-in-0">
            {panel}
          </div>
          <footer className="flex gap-2 border-t bg-background p-3">
            <Button size="lg" className="h-10 flex-1" onClick={() => void copy()}><Copy /> Copy link</Button>
            <Button size="lg" variant="outline" className="h-10" disabled={saving} onClick={() => void print()}><Printer /> Print sheet</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-lg" variant="outline" className="size-10" aria-label="More"><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              {more}
            </DropdownMenu>
          </footer>
        </aside>
      ) : (
        <BottomSheet snap={snap} onSnap={setSnap} scrollKey={item ? item.id : leg ? `${sel!.t}${leg.id}` : 'all'}>
          {panel}
        </BottomSheet>
      )}

      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
      <Shortcuts open={help} onOpen={setHelp} />
      {printing && (
        <Suspense fallback={null}>
          <PrintSheet site={site} design={design} link={link} onClose={() => setPrinting(false)} />
        </Suspense>
      )}
    </div>
  )
}

function Tool({ tip, keys, on, disabled, onClick, children }: { tip: string; keys?: string; on?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tip tip={tip} keys={keys}>
      <Button variant={on ? 'default' : 'ghost'} size="icon-lg" className="max-lg:size-11" aria-label={tip} aria-disabled={disabled} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Tip>
  )
}

function Segments({ label, value, options, onPick }: { label: string; value: string; options: { id: string; label: React.ReactNode; name?: string; tip?: string; keys?: string }[]; onPick: (id: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn(island, 'flex p-1')}>
      {options.map((o) => {
        const b = (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            aria-label={o.name}
            onClick={() => onPick(o.id)}
            className="grid h-9 place-items-center rounded-xl px-3.5 pointer-coarse:h-11 pointer-coarse:px-4 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60 aria-checked:bg-primary aria-checked:text-primary-foreground"
          >
            {o.label}
          </button>
        )
        return o.tip ? <Tip key={o.id} tip={o.tip} keys={o.keys} side="bottom">{b}</Tip> : b
      })}
    </div>
  )
}

function ScaleBar({ camera, light }: { camera: Camera; light: boolean }) {
  // rounded so it only changes when the picture visibly does
  const k = useCamera(camera, (c) => Number(c.cam.k.toPrecision(2)))
  const ft = [5, 10, 20, 25, 50, 100, 200].find((f) => f * k >= 60) ?? 200
  return (
    <div className={cn('flex items-end gap-3 pb-1 text-xs font-medium', light ? 'text-white [text-shadow:0_1px_3px_rgb(0_0_0/.8)]' : 'text-foreground')}>
      <div className="flex flex-col gap-0.5">
        {ft} ft
        <span className={cn('h-1.5 border-2 border-t-0', light ? 'border-white drop-shadow-[0_1px_1px_rgb(0_0_0/.6)]' : 'border-foreground')} style={{ width: ft * k }} />
      </div>
      <span className="flex flex-col items-center leading-3" aria-label="North is up">
        <svg viewBox="0 0 10 9" className="h-2.5 w-3" fill="currentColor" aria-hidden><path d="M5 0l5 9-5-2.500L0 9z" /></svg>N
      </span>
    </div>
  )
}

const KEYS: [string, string][] = [
  ['Hold T', 'Peek at today'],
  ['T', 'Switch between today and proposed'],
  ['C', 'Compare side by side'],
  ['P', 'Photo or plan'],
  ['D', 'Draw an area'],
  ['↑ ↓', 'Make the selected lane or bump-out bigger or smaller'],
  ['← →', 'Next lane, or a longer bump-out'],
  ['Shift ← →', 'Move the selected lane'],
  ['Delete', 'Remove what is selected'],
  ['⌘Z  ⇧⌘Z', 'Undo and redo'],
  ['+  -  0', 'Zoom in, out, and fit'],
  ['Esc', 'Step back'],
]
function Shortcuts({ open, onOpen }: { open: boolean; onOpen: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2 text-sm">
          {KEYS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt><Kbd>{k}</Kbd></dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
