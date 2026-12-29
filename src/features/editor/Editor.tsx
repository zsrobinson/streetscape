import { useEffect, useState } from 'react'
import { CloudOff, MapPinOff } from 'lucide-react'
import type { Site } from '@/lib/types'
import { loadSite, lookAgain, type SiteRow } from '@/lib/data'
import { moveSketch } from '@/lib/store'
import { go } from '@/lib/route'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import Workspace from './Workspace'
import './editor.css'

/** The first six intersections had made-up names; their links still work. */
const MOVED: Record<string, string> = {
  howard26: 'howard-st-26th-st',
  belairwhite: 'belair-rd-white-ave',
  remington27: 'remington-ave-27th-st',
  greenmount33: 'greenmount-ave-33rd-st',
  biddlebond: 'biddle-st-bond-st',
  northmaryland: 'north-ave-maryland-ave',
}

type State = { site: Site } | { bad: 'missing' | 'offline'; near?: SiteRow[] } | null

export default function Editor({ slug }: { slug: string }) {
  const [state, setState] = useState<State>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    if (MOVED[slug]) return go(MOVED[slug], { replace: true, hash: location.hash.slice(1) })
    let live = true
    setState(null)
    loadSite(slug).then(
      (site) => live && setState({ site }),
      async (e: Error) => {
        if (e.message !== 'not found') return live && setState({ bad: 'offline' })
        const { moved, near } = await lookAgain(slug).catch(() => ({ moved: undefined, near: [] }))
        if (!live) return
        if (!moved) return setState({ bad: 'missing', near })
        moveSketch(slug, moved)
        go(moved, { replace: true, hash: location.hash.slice(1) })
      },
    )
    return () => {
      live = false
    }
  }, [slug, tries])

  if (state && 'site' in state) return <Workspace site={state.site} />
  if (state?.bad)
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">{state.bad === 'missing' ? <MapPinOff /> : <CloudOff />}</EmptyMedia>
          <EmptyTitle>{state.bad === 'missing' ? 'No intersection here' : 'This intersection did not load'}</EmptyTitle>
          <EmptyDescription>
            {state.bad === 'missing' ? state.near?.length ? 'The address may be mistyped. Did you mean one of these?' : 'The address may be mistyped, or the intersection may go by another name. Find it on the map instead.' : 'Check your connection, then try again. Your sketches are safe on this device.'}
          </EmptyDescription>
        </EmptyHeader>
        {!!state.near?.length && (
          <EmptyContent>
            {state.near.map((r) => (
              <Button key={r.slug} size="lg" variant="outline" className="h-auto w-full flex-col items-start gap-0 rounded-2xl px-4 py-2.5" onClick={() => go(r.slug, { replace: true })}>
                {r.name}
                {r.hood && <span className="text-xs font-normal text-muted-foreground">{r.hood}</span>}
              </Button>
            ))}
          </EmptyContent>
        )}
        <EmptyContent className="flex-row justify-center gap-2">
          {state.bad === 'offline' && <Button size="lg" className="pointer-coarse:h-11" onClick={() => setTries((n) => n + 1)}>Try again</Button>}
          <Button size="lg" variant={state.bad === 'offline' ? 'outline' : 'default'} className="pointer-coarse:h-11" onClick={() => go(null)}>Go to the map</Button>
        </EmptyContent>
      </Empty>
    )
  return (
    <div className="fixed inset-0 bg-[#eef3ec]" aria-busy aria-label="Loading the intersection">
      <Skeleton className="absolute top-3 left-3 h-12 w-64 rounded-2xl bg-background" />
      <Spinner className="absolute top-1/2 left-1/2 size-6 -translate-x-1/2 text-leaf max-lg:top-[30%] lg:left-[calc(50%-196px)]" />
      <div className="absolute flex flex-col gap-4 bg-background p-5 max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[46%] max-lg:rounded-t-3xl lg:top-3 lg:right-3 lg:bottom-3 lg:w-95 lg:rounded-3xl">
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-12 w-full rounded-2xl" />
        <Skeleton className="h-28 w-full rounded-2xl" />
      </div>
    </div>
  )
}
