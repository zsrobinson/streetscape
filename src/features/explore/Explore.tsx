import { LocateFixedIcon, MinusIcon, PlusIcon, ScanIcon, XIcon } from 'lucide-react'
import { Component, lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { Card } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { loadIndex, type SiteRow } from '@/lib/data'
import { go } from '@/lib/route'
import { buildEngine, feet, search } from '@/lib/search'
import Answers, { answerId, NoAnswers, type Answer } from './Answers'
import type { Insets, MapHandle, Place } from './CityMap'
import SearchBox from './SearchBox'
import Sheet, { peekFor } from './Sheet'
import SpotCard, { SpotDock } from './SpotCard'
import { Recents, Starts } from './Start'
import { distance } from './words'

const CityMap = lazy(() => import('./CityMap'))

/** Kept while the app is open, so coming back from an intersection finds the search as it was. */
let keptQuery = ''

const PANEL = 408
const SHOWN = 60

const hideKeyboard = () => {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
}

type Notice = { title: string; text: string; retry?: () => void }
type Near = { at: Place; answers: Answer[] }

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

/** The part of the window not covered by an on-screen keyboard. */
function useVisibleHeight() {
  const [h, setH] = useState(() => window.visualViewport?.height ?? innerHeight)
  useEffect(() => {
    const v = window.visualViewport
    const f = () => setH(v?.height ?? innerHeight)
    ;(v ?? window).addEventListener('resize', f)
    return () => (v ?? window).removeEventListener('resize', f)
  }, [])
  return h
}

function useWindowHeight() {
  const [h, setH] = useState(innerHeight)
  useEffect(() => {
    const f = () => setH(innerHeight)
    window.addEventListener('resize', f)
    return () => window.removeEventListener('resize', f)
  }, [])
  return h
}

class IfMapBreaks extends Component<{ onBreak(): void; children: ReactNode }, { broke: boolean }> {
  state = { broke: false }
  static getDerivedStateFromError = () => ({ broke: true })
  componentDidCatch() {
    this.props.onBreak()
  }
  render() {
    return this.state.broke ? null : this.props.children
  }
}

function Told({ notice, onClose }: { notice: Notice; onClose?: () => void }) {
  return (
    <Alert role="status">
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>{notice.text}</AlertDescription>
      <AlertAction>
        {notice.retry ? (
          <Button size="sm" variant="secondary" onClick={notice.retry}>
            Try again
          </Button>
        ) : (
          onClose && (
            <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={onClose}>
              <XIcon />
            </Button>
          )
        )}
      </AlertAction>
    </Alert>
  )
}

export default function Explore() {
  const wide = useMedia('(min-width: 800px)')
  const mouse = useMedia('(hover: hover) and (pointer: fine)')
  const visible = useVisibleHeight()
  const peek = peekFor(useWindowHeight())
  const map = useRef<MapHandle>(null)

  const [rows, setRows] = useState<SiteRow[] | null>(null)
  const [noIndex, setNoIndex] = useState(false)
  const [query, setQueryRaw] = useState(keptQuery)
  const [active, setActive] = useState(0)
  const [chosen, setChosen] = useState(false) // the person moved to an answer, rather than it being first by default
  const [shut, setShut] = useState(false) // phone: the answers are folded away to see the map
  const [near, setNear] = useState<Near | null>(null)
  const [locating, setLocating] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [streetsGone, setStreetsGone] = useState(false)
  const [noMap, setNoMap] = useState(false)
  const [mapTry, setMapTry] = useState(0)
  const [over, setOver] = useState<SiteRow | null>(null)
  const [picked, setPicked] = useState<SiteRow | null>(null)
  const [pointed, setPointed] = useState<SiteRow | null>(null)

  useEffect(() => {
    document.title = 'Streetscape: sketch safer streets in Baltimore'
  }, [])

  const load = useCallback(() => {
    setNoIndex(false)
    loadIndex().then(setRows, () => setNoIndex(true))
  }, [])
  useEffect(load, [load])

  const setQuery = (q: string) => {
    keptQuery = q
    setQueryRaw(q)
    setActive(0)
    setChosen(false)
    setShut(false)
    setPicked(null)
    if (q) setNear(null)
  }

  const engine = useMemo(() => rows && buildEngine(rows), [rows])
  const asked = useDeferredValue(query)
  const results = useMemo(() => (engine && asked.trim() ? search(engine, asked, 500) : null), [engine, asked])

  const answers = useMemo<Answer[]>(() => {
    if (results) return [...results.hits.slice(0, SHOWN), ...results.others]
    return near?.answers ?? []
  }, [results, near])
  const lit = useMemo(() => (results?.hits.length ? results.hits.map((h) => h.row) : null), [results])

  const open = useCallback((row: SiteRow) => go(row.slug), [])

  const top = useRef<HTMLDivElement>(null)
  const insets = useMemo<Insets>(
    () => (wide ? { left: PANEL + 16, top: 0, right: 0, bottom: 0 } : { left: 0, right: 0, top: 72, bottom: peek }),
    [wide, peek],
  )

  /** What the map should keep clear of right now: on a phone that depends on the answers, the sheet and the keyboard. */
  const clear = (): Insets => {
    if (wide || !top.current) return insets
    const foot = innerHeight - (window.visualViewport?.height ?? innerHeight)
    const under = top.current.getBoundingClientRect().bottom
    // too little left to be useful: aim for the view once the answers are folded away
    return innerHeight - foot - under < 200 ? { ...insets, bottom: 24 } : { ...insets, top: under, bottom: foot }
  }

  // the map follows the search, once typing pauses. Coming back to a kept search leaves the map where it was.
  const followed = useRef(asked)
  useEffect(() => {
    if (followed.current === asked || !lit?.length || lit.length >= 500) return
    const t = setTimeout(() => {
      followed.current = asked
      map.current?.show(lit, { maxZoom: lit.length === 1 ? 17 : 16, clear: clear() })
    }, 350)
    return () => clearTimeout(t)
  }, [lit, asked])

  const locate = () => {
    setNotice(null)
    if (!navigator.geolocation) return setNotice({ title: 'Location is not available', text: 'This browser cannot share where you are. Search for a street near you instead.' })
    if (!rows) return
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false)
        const at = { lon: coords.longitude, lat: coords.latitude }
        const ranked = rows.map((row) => ({ row, d: feet(row, at) })).sort((a, b) => a.d - b.d).slice(0, 12)
        const away = ranked[0].d
        if (away > 5280)
          return setNotice({
            title: 'You are outside Baltimore',
            text: `The nearest intersection here is about ${distance(away)} away. Search for one, or pick a place to start.`,
          })
        setQuery('')
        setNear({ at, answers: ranked.map(({ row, d }) => ({ row, extra: `${distance(d)} away` })) })
        // after the list has taken its place, so the map knows what is covered
        setTimeout(() => map.current?.show([at, ...ranked.slice(0, 4).map((r) => r.row)], { maxZoom: 17, clear: clear() }), 60)
      },
      (e) => {
        setLocating(false)
        setNotice(
          e.code === e.PERMISSION_DENIED
            ? { title: 'Location is turned off', text: 'To use it, allow location for this site in your browser settings. Or search for a street near you.' }
            : { title: 'Could not find where you are', text: 'Your device did not give a location. Try again in a moment, or search for a street near you.' },
        )
      },
      { timeout: 10_000, maximumAge: 60_000 },
    )
  }

  const searching = !!query.trim()
  const listing = (searching || !!near) && !(shut && !wide)

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (query) setQuery('')
      else if (near) setNear(null)
      else e.currentTarget.blur()
      return
    }
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!answers.length) return
      e.preventDefault()
      setShut(false)
      // the first press shows the answer that was already highlighted
      if (!chosen && active === 0 && e.key === 'ArrowDown' && answers.length > 1 && !wide) setActive(1)
      else setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + answers.length) % answers.length)
      setChosen(true)
    } else if (e.key === 'Enter') {
      // the list may be a keystroke behind; Enter answers what is in the box
      const row = asked === query ? answers[active]?.row : engine && search(engine, query, 1).hits[0]?.row
      if (row) open(row)
    }
  }

  // one ring on the map at a time: what the pointer is on, then what was tapped, then the highlighted answer
  const answer = listing || searching ? (answers[active]?.row ?? null) : null
  const showAnswer = !!answer && wide && (chosen || answers.length === 1)
  const focus = over ?? picked ?? pointed ?? answer
  const card = !wide ? null : over ? <SpotCard row={over} /> : picked ? <SpotCard row={picked} onOpen={() => open(picked)} /> : !pointed && showAnswer ? <SpotCard row={answer} /> : null


  // phones: the answers must fit above the keyboard, and leave some map when there is none
  const [topHeight, setTopHeight] = useState(0)
  useLayoutEffect(() => {
    if (top.current) setTopHeight(top.current.getBoundingClientRect().top)
  }, [wide])
  const room = Math.min(visible - topHeight - 76, innerHeight * 0.44)

  const heading = near && !searching ? (
    <span className="flex items-center justify-between">
      Nearest to you
      <Button size="xs" variant="ghost" onClick={() => setNear(null)}>
        Close
      </Button>
    </span>
  ) : results?.about ? (
    `${results.total === 1 ? 'One intersection' : `${results.total} intersections`} ${results.about.kind === 'street' ? 'on' : 'in'} ${results.about.label}${results.total > 1 ? ', busiest first' : ''}`
  ) : results ? (
    results.total === 1 ? 'Best match' : `${results.total.toLocaleString('en-US')} matches, busiest first`
  ) : null

  const list = !listing ? null : searching && !rows ? (
    noIndex ? null : (
      <div className="flex items-center gap-2.5 px-2.5 py-3 text-sm text-muted-foreground">
        <Spinner /> Loading the city’s intersections
      </div>
    )
  ) : results && !answers.length ? (
    <NoAnswers query={asked} results={results} onTry={setQuery} />
  ) : answers.length ? (
    <Answers
      label={searching ? 'Matching intersections' : 'Intersections near you'}
      heading={heading}
      answers={answers}
      split={results ? Math.min(results.hits.length, SHOWN) : undefined}
      active={active}
      onActive={(i) => {
        setActive(i)
        setChosen(true)
      }}
      onOpen={open}
      foot={results && results.total > SHOWN ? `The other ${(results.total - SHOWN).toLocaleString('en-US')} are marked on the map.` : null}
    />
  ) : null

  const retry = () => {
    load()
    if (streetsGone) {
      setStreetsGone(false)
      setMapTry((n) => n + 1)
    }
  }
  const told = (
    <>
      {noIndex && <Told notice={{ title: 'Intersections did not load', text: 'Check your connection. The starting points still open.', retry }} />}
      {notice && <Told notice={notice} onClose={() => setNotice(null)} />}
      {streetsGone && !noIndex && !noMap && (
        <Told
          notice={{
            title: 'Street map did not load',
            text: 'The dots, search and starting points still work.',
            retry,
          }}
        />
      )}
    </>
  )
  const anyTold = noIndex || !!notice || (streetsGone && !noMap)

  const box = (
    <div className="flex items-center gap-2">
      <SearchBox
        value={query}
        onChange={setQuery}
        onKeyDown={onKeyDown}
        onFocus={() => setShut(false)}
        open={listing && answers.length > 0}
        active={listing && answers.length ? answerId(active) : undefined}
        eager={wide && mouse}
      />
      <Button variant="secondary" className="h-11 max-[799px]:w-11 max-[799px]:px-0" onClick={locate} disabled={locating || !rows} aria-label="Near me">
        {locating ? <Spinner /> : <LocateFixedIcon />}
        <span className="max-[799px]:hidden">Near me</span>
      </Button>
    </div>
  )

  const intro = <p className="text-pretty">Pick an intersection in Baltimore and sketch a safer version on top of its aerial photo.</p>

  return (
    <main className="fixed inset-0 overflow-hidden" style={{ '--map-foot': wide ? '0px' : picked ? '216px' : searching || (near && !shut) ? 'env(safe-area-inset-bottom)' : `calc(${peek}px + env(safe-area-inset-bottom))` } as React.CSSProperties}>
      {!wide && <h1 className="sr-only">Streetscape</h1>}
      <div className="absolute inset-0 bg-[#e9f4eb]">
        {noMap ? (
          <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground" style={{ paddingLeft: insets.left + 32, paddingBottom: insets.bottom }}>
            <p className="max-w-72 text-balance">This browser could not draw the map. Search and the starting points still work.</p>
          </div>
        ) : (
          <IfMapBreaks key={mapTry} onBreak={() => setNoMap(true)}>
            <Suspense fallback={null}>
              <CityMap
                ref={map}
                rows={rows}
                lit={lit}
                focus={focus}
                you={near?.at ?? null}
                insets={insets}
                card={card}
                onHover={setOver}
                onPick={(row, touch) => {
                  if (!touch && row) return open(row)
                  setPicked(row)
                  setShut(true)
                  hideKeyboard()
                }}
                onDrag={() => {
                  setShut(true)
                  if (!wide) hideKeyboard()
                }}
                onStreets={(s) => setStreetsGone(s === 'failed')}
                onNoMap={() => setNoMap(true)}
              />
            </Suspense>
          </IfMapBreaks>
        )}
      </div>

      {wide ? (
        <Card className="absolute top-4 bottom-4 left-4 z-20 h-fit max-h-[calc(100%-2rem)] gap-0 py-0 shadow-lg" style={{ width: PANEL - 8 }}>
          <header className="px-4.5 pt-4.5 pb-4">
            <h1 className="flex items-center gap-2 text-sm font-semibold">
              <img src="/favicon.svg" alt="" className="size-6" />
              Streetscape
            </h1>
            <div className="mt-3 text-xl leading-snug font-medium tracking-tight [@media(max-height:560px)]:hidden">{intro}</div>
          </header>
          <div className="px-4 pb-3">{box}</div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pt-1 pb-4">
            {anyTold && <div className="grid gap-2 px-2 pb-4">{told}</div>}
            {list ?? (
              <div className="grid gap-5">
                <Recents rows={rows} />
                <Starts rows={rows} onHover={setPointed} />
              </div>
            )}
          </div>
        </Card>
      ) : (
        <>
          <div ref={top} className="absolute inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 grid gap-2">
            <Card className="gap-0 rounded-3xl p-1.5 shadow-lg">
              {box}
              {list && (
                <div className="mt-1.5 overflow-y-auto overscroll-contain pb-1" style={{ maxHeight: Math.max(160, room) }}>
                  {list}
                </div>
              )}
            </Card>
            {anyTold && told}
          </div>
          {picked && (
            <div className="absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-20 duration-200 animate-in fade-in-0 slide-in-from-bottom-4 motion-reduce:animate-none">
              <SpotDock row={picked} onOpen={() => open(picked)} onClose={() => setPicked(null)} />
            </div>
          )}
          <Sheet label="Places to start" peek={peek} hidden={(searching && !noIndex) || (!!near && !shut) || !!picked}>
            <div className="grid gap-4">
              <div className="px-2.5 text-[15px] leading-snug font-medium">{intro}</div>
              <Recents rows={rows} />
              <Starts rows={rows} onHover={setPointed} />
            </div>
          </Sheet>
        </>
      )}

      {wide && !noMap && (
        <ButtonGroup orientation="vertical" className="absolute right-4 bottom-10 z-10 rounded-2xl shadow-md" aria-label="Map controls">
          {([['Zoom in', PlusIcon, () => map.current?.zoom(1)], ['Zoom out', MinusIcon, () => map.current?.zoom(-1)], ['Show the whole city', ScanIcon, () => map.current?.home()]] as const).map(([label, Icon, act]) => (
            <Tooltip key={label}>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon-lg" aria-label={label} onClick={act}>
                  <Icon />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="left">{label}</TooltipContent>
            </Tooltip>
          ))}
        </ButtonGroup>
      )}
    </main>
  )
}
