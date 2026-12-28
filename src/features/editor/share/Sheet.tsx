import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import type { Backdrop, Design, Site, Strip } from '@/lib/types'
import { kind, legView } from '@/lib/lanes'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { headline, stats } from '../model/metrics'
import { flipped, ft, legTitle } from '../model/names'
import { drawScene, extent, label } from './render'

const lanes = (strips: Strip[]) => strips.map((s) => `${s.k === 'drive' ? 'Travel' : s.k === 'walk' ? 'Sidewalk' : kind(s.k).label.replace(' lane', '')} ${ft(s.w)}`).join(', ')

/** One page to hand to the city: before, after, and the numbers. */
export default function PrintSheet({ site, design, link, onClose }: { site: Site; design: Design; link: string; onClose: () => void }) {
  const [backdrop, setBackdrop] = useState<Backdrop>('photo')
  const [pics, setPics] = useState<{ before: string; after: string } | null>(null)
  const [today] = useState(() => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }))
  const s = useMemo(() => stats(site, design), [site, design])

  useEffect(() => {
    let live = true
    setPics(null)
    const one = async (view: 'existing' | 'proposed') => {
      const box = extent(site, 1)
      const { canvas } = await drawScene({ site, design, view, backdrop, box, width: 1300 })
      label(canvas, site, design, view, box, s, 34)
      return canvas.toDataURL('image/jpeg', 0.9)
    }
    void Promise.all([one('existing'), one('proposed')]).then(([before, after]) => live && setPics({ before, after }))
    return () => {
      live = false
    }
  }, [site, design, backdrop, s])

  // many streets make a long table: set it smaller until it all fits on one letter page
  const page = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = page.current!
    for (let z = 1; ; z -= 0.04) {
      el.style.zoom = String(z)
      el.style.setProperty('--w', `${7.5 / z}in`)
      if (el.offsetHeight <= (10 * 96) / z || z < 0.62) break
    }
  }, [site, design, link])

  // only the sheet goes to the printer
  useEffect(() => {
    document.documentElement.classList.add('printing-sheet')
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', esc, true)
    return () => {
      document.documentElement.classList.remove('printing-sheet')
      window.removeEventListener('keydown', esc, true)
    }
  }, [onClose])

  const changed = site.legs.filter((l) => design.plan?.[l.id]?.strips)
  return createPortal(
    <div className="print-sheet fixed inset-0 z-50 overflow-auto bg-muted" role="dialog" aria-modal aria-label="Before and after sheet">
      <div className="sheet-bar sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur">
        <Button variant="ghost" size="lg" className="pointer-coarse:h-11" onClick={onClose} autoFocus>
          <ArrowLeft /> Back
        </Button>
        <span className="mr-auto hidden text-sm text-muted-foreground sm:block">One page to share with neighbours or the city’s transportation department</span>
        <ToggleGroup type="single" value={backdrop} onValueChange={(v) => v && setBackdrop(v as Backdrop)} aria-label="Pictures" className="max-sm:ml-auto">
          <ToggleGroupItem value="photo" className="pointer-coarse:h-11">Photo</ToggleGroupItem>
          <ToggleGroupItem value="plan" className="pointer-coarse:h-11">Plan</ToggleGroupItem>
        </ToggleGroup>
        <Button size="lg" className="pointer-coarse:h-11" disabled={!pics} onClick={() => window.print()}>
          <Printer /> Print or save as PDF
        </Button>
      </div>
      <div className="sheet-wrap overflow-x-auto p-4 sm:p-8">
        <article className="sheet-page mx-auto w-[7.5in] bg-white p-[0.5in] text-[10.5pt] leading-snug text-[#1d3529] shadow-xl [box-sizing:content-box]">
          <div ref={page} className="w-[var(--w,7.5in)]">
          <header className="flex items-end justify-between gap-6">
            <div>
              <h1 className="text-[21pt] leading-tight font-semibold tracking-tight">{site.name}</h1>
              <p className="text-[11.5pt] text-[#4f6359]">{site.hood ? `${site.hood}, Baltimore` : 'Baltimore'}</p>
            </div>
            <p className="shrink-0 text-[#4f6359]">{today}</p>
          </header>
          <div className="mx-auto mt-4 grid grid-cols-2 gap-4" style={{ width: site.legs.length > 7 ? '74%' : undefined }}>
            {(['before', 'after'] as const).map((k) => (
              <figure key={k}>
                <div className="grid aspect-square place-items-center overflow-hidden rounded-lg bg-[#eef3ec]">{pics ? <img src={pics[k]} alt={k === 'before' ? 'The street today' : 'The proposal'} className="size-full" /> : <Spinner className="size-5 text-leaf" />}</div>
                <figcaption className="mt-1.5 font-semibold">{k === 'before' ? 'Today' : 'Proposed'}</figcaption>
              </figure>
            ))}
          </div>
          {headline(s) && (
            <p className="mt-3 text-[13pt] font-semibold">
              {headline(s)}
              {s.reclaimed >= 50 && !headline(s)!.includes('sq ft') ? `, and ${(Math.round(s.reclaimed / 10) * 10).toLocaleString('en-US')} sq ft of pavement given back to people` : ''}.
            </p>
          )}
          <table className="mt-3 w-full border-collapse text-left text-[9.5pt] [&_td]:border-t [&_td]:border-[#d6e0d6] [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top [&_th]:pr-3 [&_th]:pb-1 [&_th]:font-semibold">
            <thead>
              <tr>
                <th>Crossing</th>
                <th>Today</th>
                <th>Proposed</th>
                <th>Time in the street</th>
              </tr>
            </thead>
            <tbody>
              {site.legs.map((leg, i) => {
                const { now, next } = s.legs[i]
                const t = legTitle(site, leg)
                return (
                  <tr key={leg.id}>
                    <td>{t.name} <span className="text-[#5c7066]">{t.side}</span></td>
                    <td className="tabular-nums">{Math.round(now.longest)} ft</td>
                    <td className="font-semibold tabular-nums">{next.parts.length > 1 ? `${next.parts.map((x) => Math.round(x)).join(' + ')} ft, with an island` : `${Math.round(next.longest)} ft`}</td>
                    <td className="tabular-nums">{now.seconds === next.seconds ? `${now.seconds} sec` : `${now.seconds} sec now, ${next.seconds} proposed`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {changed.length > 0 && (
            <>
              <h2 className="mt-4 mb-1 font-semibold">Lane widths, in feet, curb to curb</h2>
              <table className="w-full border-collapse text-left text-[9pt] [&_td]:border-t [&_td]:border-[#d6e0d6] [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top">
                <tbody>
                  {changed.map((leg) => {
                    const order = (x: Strip[]) => (flipped(leg) ? [...x].reverse() : x)
                    const t = legTitle(site, leg)
                    return (
                      <tr key={leg.id}>
                        <td className="w-[28%]">{t.name} <span className="text-[#5c7066]">{t.side}</span></td>
                        <td>
                          <span className="text-[#5c7066]">Today: {lanes(order(legView(leg, design, 'existing').strips))}</span>
                          <br />
                          Proposed: {lanes(order(legView(leg, design, 'proposed').strips))}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </>
          )}
          <footer className="mt-4 border-t border-[#d6e0d6] pt-2 text-[8pt] leading-normal text-[#5c7066]">
            <p className="break-all text-[#1d3529]">Open or change this design: {link}</p>
            <p className="mt-1">
              A sketch for conversation, not an engineering drawing. Times assume a walking pace of 3.5 ft a second. Today’s lanes come from public records and the photo and may be off. Aerial photo: State of Maryland, MD iMAP, 2025. Curbs and streets: City of Baltimore. Lanes and buildings: © OpenStreetMap contributors.
            </p>
          </footer>
          </div>
        </article>
      </div>
    </div>,
    document.body,
  )
}
