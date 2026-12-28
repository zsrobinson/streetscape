import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import type { SiteRow } from '@/lib/data'
import { cn } from '@/lib/utils'
import Preview from './Preview'
import { control, traffic } from './words'

/** The same mark the map uses, so the card doubles as the map's legend. */
export function Mark({ row, className }: { row: SiteRow; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full border-[1.5px]',
        row.control === 'signal' ? 'border-[#3d9560] bg-[#3d9560]' : row.control === 'stop' ? 'border-[#7cc797] bg-[#7cc797]' : 'border-[#7cc797] bg-white',
        className,
      )}
    />
  )
}

function Facts({ row }: { row: SiteRow }) {
  const count = traffic(row)
  return (
    <ul className="grid gap-1 text-[13px]">
      <li className="flex items-center gap-2">
        <Mark row={row} />
        {control(row)}
      </li>
      <li className="pl-4.5">{row.legs} roadways meet</li>
      {count && <li className="pl-4.5">{count}</li>}
    </ul>
  )
}

/** What a dot stands for: its photo, name and the few facts that matter. */
export default function SpotCard({ row, onOpen }: { row: SiteRow; onOpen?: () => void }) {
  return (
    <Card size="sm" className="gap-3 pt-0 shadow-lg">
      <Preview key={row.slug} lon={row.lon} lat={row.lat} w={248} h={140} />
      <CardHeader className="gap-0.5">
        <CardTitle className="leading-snug">{row.name}</CardTitle>
        {row.hood && <CardDescription>{row.hood}</CardDescription>}
      </CardHeader>
      <CardContent>
        <Facts row={row} />
      </CardContent>
      {onOpen && (
        <CardFooter>
          <Button size="lg" className="pointer-events-auto w-full" onClick={onOpen}>
            Open
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

/** The same card for phones, docked at the foot of the screen where a thumb reaches it. */
export function SpotDock({ row, onOpen, onClose }: { row: SiteRow; onOpen(): void; onClose(): void }) {
  return (
    <Card size="sm" className="gap-3 p-3 shadow-lg" role="region" aria-label={row.name}>
      <div className="flex gap-3">
        <Preview key={row.slug} lon={row.lon} lat={row.lat} w={132} h={132} feet={230} className="w-33 shrink-0 self-start rounded-2xl" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1">
            <CardTitle className="flex-1 pt-0.5 leading-snug text-balance">{row.name}</CardTitle>
            <Button size="icon" variant="ghost" aria-label="Close" className="-mt-1 -mr-1" onClick={onClose}>
              <XIcon />
            </Button>
          </div>
          {row.hood && <CardDescription className="mb-2">{row.hood}</CardDescription>}
          <Facts row={row} />
        </div>
      </div>
      <Button size="lg" className="h-11 w-full" onClick={onOpen}>
        Open
      </Button>
    </Card>
  )
}
