import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import type { SiteRow } from '@/lib/data'
import { useRecent } from '@/lib/recent'
import { go } from '@/lib/route'
import Preview from './Preview'
import { STARTS, settle } from './starts'
import { ago } from './words'

/** Lets a plain click stay in the app while middle-click and "open in new tab" keep working. */
export const link = (slug: string, hash?: string) => ({
  href: `/${slug}${hash ? `#${hash}` : ''}`,
  onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return
    e.preventDefault()
    go(slug, { hash })
  },
})

export function Recents({ rows }: { rows: SiteRow[] | null }) {
  const recent = useRecent()
  if (!recent.length) return null
  const spot = new Map(rows?.map((r) => [r.slug, r]))
  return (
    <section aria-labelledby="recent">
      <h2 id="recent" className="px-2.5 pb-1 text-sm font-medium">
        Recent
      </h2>
      <ItemGroup className="gap-0!">
        {recent.slice(0, 3).map((r) => {
          const row = spot.get(r.slug)
          return (
            <Item key={r.slug} asChild size="xs" role="listitem" className="flex-nowrap gap-3">
              <a {...link(r.slug, r.hash)}>
                <ItemMedia variant="image" className="size-10! rounded-xl! bg-accent">
                  {row && <Preview lon={row.lon} lat={row.lat} w={40} h={40} feet={190} className="size-full" />}
                </ItemMedia>
                <ItemContent>
                  <ItemTitle className="block">{r.name}</ItemTitle>
                  <ItemDescription className="text-[13px]">
                    {r.hash ? 'Your design, ' : 'Opened '}
                    {ago(r.at)}
                  </ItemDescription>
                </ItemContent>
              </a>
            </Item>
          )
        })}
      </ItemGroup>
    </section>
  )
}

export function Starts({ rows, onHover }: { rows: SiteRow[] | null; onHover(row: SiteRow | null): void }) {
  return (
    <section aria-labelledby="starts">
      <h2 id="starts" className="px-2.5 pb-2 text-sm font-medium">
        Good places to start
      </h2>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-3.5 px-2.5">
        {STARTS.map((s) => {
          const slug = settle(s, rows)
          const row = rows?.find((r) => r.slug === slug) ?? null
          return (
            <li key={s.slug}>
              <a
                {...link(slug)}
                onPointerEnter={(e) => e.pointerType === 'mouse' && onHover(row)}
                onPointerLeave={() => onHover(null)}
                className="group block rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Preview lon={s.lon} lat={s.lat} w={172} h={104} feet={300} className="rounded-2xl ring-primary transition-shadow group-hover:ring-3" />
                <span className="mt-1.5 block text-sm leading-snug font-medium">{s.name}</span>
                <span className="block text-[13px] leading-snug text-muted-foreground">{s.kind}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
