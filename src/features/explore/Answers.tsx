import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import type { SiteRow } from '@/lib/data'
import type { Results, Span } from '@/lib/search'
import { cn } from '@/lib/utils'
import { Mark } from './SpotCard'

/** One line in a list of intersections, whatever put it there. */
export interface Answer {
  row: SiteRow
  name?: Span[]
  hood?: Span[]
  /** shown after the neighbourhood, such as a distance */
  extra?: string
}

function Marked({ text, spans }: { text: string; spans?: Span[] }) {
  if (!spans?.length) return text
  const out: ReactNode[] = []
  let at = 0
  for (const [a, b] of spans) {
    if (a > at) out.push(text.slice(at, a))
    out.push(
      <mark key={a} className="bg-transparent font-semibold text-leaf">
        {text.slice(a, b)}
      </mark>,
    )
    at = b
  }
  out.push(text.slice(at))
  return out
}

export const answerId = (i: number) => `answer-${i}`

interface ListProps {
  label: string
  /** a quiet line above the list */
  heading: ReactNode
  answers: Answer[]
  /** where the looser matches begin, if any */
  split?: number
  active: number
  onActive(i: number): void
  onOpen(row: SiteRow): void
  foot?: ReactNode
}

export default function Answers({ label, heading, answers, split, active, onActive, onOpen, foot }: ListProps) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active, answers])
  return (
    <div>
      <div className="px-2.5 pt-1 pb-1.5 text-[13px] text-muted-foreground">{heading}</div>
      <div ref={list} id="answers" role="listbox" aria-label={label}>
        {answers.map(({ row, name, hood, extra }, i) => (
          <div key={row.slug}>
            {i === split && i > 0 && <div className="px-2.5 pt-3 pb-1.5 text-[13px] text-muted-foreground">Less exact matches</div>}
            <Item
              id={answerId(i)}
              role="option"
              aria-selected={i === active}
              size="xs"
              className={cn('scroll-my-2 cursor-pointer flex-nowrap gap-3 py-2 pointer-coarse:py-2.5', i === active && 'bg-accent')}
              onPointerMove={(e) => e.pointerType === 'mouse' && i !== active && onActive(i)}
              onClick={() => onOpen(row)}
            >
              <ItemMedia>
                <Mark row={row} className="translate-y-1" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle className="block font-medium">
                  <Marked text={row.name} spans={name} />
                </ItemTitle>
                <ItemDescription className="line-clamp-1 text-[13px]">
                  <Marked text={row.hood ?? 'Baltimore'} spans={hood} />
                  {extra && `, ${extra}`}
                </ItemDescription>
              </ItemContent>
            </Item>
          </div>
        ))}
      </div>
      {foot && <div className="px-2.5 pt-2 pb-1 text-[13px] text-muted-foreground">{foot}</div>}
    </div>
  )
}

/** Nothing matched: say why, and offer something that will. */
export function NoAnswers({ query, results, onTry }: { query: string; results: Results; onTry(q: string): void }) {
  const tries = results.apart ?? ['charles and north', 'harford rd', 'fells point']
  return (
    <Empty className="gap-3 px-4 py-8" role="status">
      <EmptyHeader>
        <EmptyTitle className="text-base">{results.apart ? 'These two do not meet' : 'No match'}</EmptyTitle>
        <EmptyDescription>
          {results.apart
            ? `${results.apart[0]} and ${results.apart[1]} are both on the map, but there is no intersection between them. See each one instead:`
            : `Nothing in Baltimore city matches “${query.trim()}”. Type two streets, one street, or a neighborhood. For example:`}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center gap-2">
        {tries.map((t) => (
          <Button key={t} variant="secondary" onClick={() => onTry(t)}>
            {t}
          </Button>
        ))}
      </EmptyContent>
    </Empty>
  )
}
