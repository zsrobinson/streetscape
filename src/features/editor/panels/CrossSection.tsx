import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { Leg, Strip } from '@/lib/types'
import { dragLine, hasDir, limits, moveStrip } from '@/lib/lanes'
import { cn } from '@/lib/utils'
import { curbName, dirWords, flipped, ft } from '../model/names'
import { dark, FILL, kindLabel } from './kinds'
import { FlowArrow, KindIcon } from './parts'

interface Props {
  leg: Leg
  strips: Strip[]
  sel: number | null
  onSel: (i: number) => void
  onChange: (strips: Strip[], how: 'record' | 'live') => void
  checkpoint: () => void
}

let serial = 0

/**
 * The street from curb to curb, drawn to scale. Tap a lane to pick it, drag it sideways to reorder,
 * drag the line between two lanes to trade width. It reads the way the street lies on the map.
 */
export function CrossSection({ leg, strips, sel, onSel, onChange, checkpoint }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const flip = flipped(leg)
  const n = strips.length
  const width = strips.reduce((a, s) => a + s.w, 0)
  /** strip index at a position on screen, and back */
  const real = (i: number) => (flip ? n - 1 - i : i)
  const list = Array.from({ length: n }, (_, i) => strips[real(i)])
  const lefts = list.map((_, i) => list.slice(0, i).reduce((a, s) => a + s.w, 0))

  // each lane keeps its own element while others move around it, so the change can be seen happening
  const keys = useRef<number[]>([])
  if (keys.current.length !== n) keys.current = strips.map(() => ++serial)

  const [lift, setLift] = useState<{ i: number; dx: number } | null>(null)
  const [pull, setPull] = useState<number | null>(null)
  const drag = useRef<{ x: number; grab: number; i: number; on: boolean } | null>(null)
  const latest = useRef(strips)
  useLayoutEffect(() => {
    latest.current = strips
  })
  const perFt = () => box.current!.clientWidth / width

  const bodyDown = (e: PointerEvent<HTMLElement>, i: number) => {
    if (e.button !== 0) return
    const r = box.current!.getBoundingClientRect()
    drag.current = { x: e.clientX, grab: e.clientX - r.left - lefts[i] * perFt(), i, on: false }
  }
  const bodyMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.on) {
      if (Math.abs(e.clientX - d.x) < 6 || n < 2) return
      d.on = true
      e.currentTarget.setPointerCapture(e.pointerId)
      checkpoint()
      onSel(real(d.i))
    }
    const r = box.current!.getBoundingClientRect()
    const k = perFt()
    const w = list[d.i].w
    const at = (e.clientX - r.left - d.grab) / k
    // swap once the middle of this lane passes the middle of its neighbour
    let to = d.i
    const mid = at + w / 2
    if (d.i > 0 && mid < lefts[d.i - 1] + list[d.i - 1].w / 2 + w / 2 && at < lefts[d.i - 1] + list[d.i - 1].w / 2) to = d.i - 1
    else if (d.i < n - 1 && at + w > lefts[d.i + 1] + list[d.i + 1].w / 2) to = d.i + 1
    if (to !== d.i) {
      const [a, b] = [real(d.i), real(to)]
      const ks = [...keys.current]
      const [moved] = ks.splice(a, 1)
      ks.splice(b, 0, moved)
      keys.current = ks
      onChange(moveStrip(latest.current, a, b), 'live')
      onSel(b)
      const left = to < d.i ? lefts[to] : lefts[d.i] + list[to].w
      d.i = to
      setLift({ i: to, dx: (at - left) * k })
    } else setLift({ i: d.i, dx: (at - lefts[d.i]) * k })
  }
  const bodyUp = (i: number) => {
    const d = drag.current
    drag.current = null
    setLift(null)
    if (d && !d.on) onSel(real(i))
  }

  const lineProps = (i: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      checkpoint()
      setPull(i)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (pull !== i || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      const r = box.current!.getBoundingClientRect()
      const w = Math.round(((e.clientX - r.left) / perFt() - lefts[i]) * 2) / 2
      // the line after screen position i is the line after strip real(i), or before it when mirrored
      const pair = list[i].w + list[i + 1].w
      onChange(flip ? dragLine(latest.current, real(i + 1), pair - w) : dragLine(latest.current, i, w), 'live')
    },
    onPointerUp: () => setPull(null),
    onPointerCancel: () => setPull(null),
  })

  return (
    <div>
      <div className="flex h-28 touch-pan-y items-stretch overflow-hidden rounded-2xl bg-[#e3e9e0] select-none">
        <div className="mt-3 w-3.5 shrink-0 border-r-3 border-[#b9c4b8] bg-[#d3dcd1]" />
        <div ref={box} className="relative min-w-0 flex-1" role="listbox" aria-label="Lanes, curb to curb">
          {list.map((s, i) => {
            const px = (s.w / width) * 316
            const on = sel === real(i)
            const up = lift?.i === i
            const low = s.w < limits(s).min - 0.05
            return (
              <button
                key={keys.current[real(i)]}
                type="button"
                role="option"
                aria-selected={on}
                aria-label={`${kindLabel(s)}${s.d ? `, ${dirWords(leg, s)}` : ''}, ${ft(s.w)} feet`}
                onPointerDown={(e) => bodyDown(e, i)}
                onPointerMove={bodyMove}
                onPointerUp={() => bodyUp(i)}
                onPointerCancel={() => bodyUp(i)}
                onClick={(e) => e.detail === 0 && onSel(real(i))}
                className={cn(
                  'absolute inset-y-0 flex flex-col items-center justify-between overflow-hidden pt-2.5 pb-1.5 outline-none focus-visible:z-10 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset',
                  dark(s.k) ? 'text-[#234432]' : 'text-white',
                  s.k === 'walk' ? 'top-1.5' : 'top-3',
                  up ? 'z-20 cursor-grabbing rounded-xl shadow-xl brightness-110' : 'cursor-grab',
                  !lift && pull == null && 'transition-[left,width] duration-200',
                  lift && !up && 'transition-[left] duration-150',
                )}
                style={{ left: `${(lefts[i] / width) * 100}%`, width: `${(s.w / width) * 100}%`, background: FILL[s.k], transform: up ? `translateX(${lift.dx}px) translateY(-3px)` : undefined }}
              >
                {on && <span className="pointer-events-none absolute inset-0 border-3 border-[#a8ecc4]" style={{ borderRadius: up ? 12 : 0 }} />}
                <span className={cn('flex flex-col items-center gap-1', px < 20 && 'invisible')}>
                  <KindIcon k={s.k} className={px < 30 ? 'size-3.5' : 'size-5'} />
                  {hasDir(s.k) && <FlowArrow leg={leg} d={s.d} />}
                </span>
                <span className={cn('rounded-md px-1 text-xs font-semibold tabular-nums', px < 26 && 'text-[10px] tracking-tight', s.k === 'buffer' && 'bg-[#59635f]', low && 'bg-amber-300 text-amber-950')}>{ft(s.w)}</span>
              </button>
            )
          })}
          {!lift &&
            list.slice(1).map((s, i) => (
              <div
                key={`l${i}`}
                role="separator"
                aria-label={`Line between ${kindLabel(list[i]).toLowerCase()} and ${kindLabel(s).toLowerCase()}. Drag to trade width.`}
                className="group absolute inset-y-0 z-10 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none justify-center pointer-coarse:w-6"
                style={{ left: `${(lefts[i + 1] / width) * 100}%` }}
                {...lineProps(i)}
              >
                <span className={cn('mt-3 w-px flex-1 bg-white/70 transition-all group-hover:w-1 group-hover:bg-white', pull === i && 'w-1 bg-white')} />
                <span className={cn('absolute top-1/2 h-6 w-1.5 -translate-y-1/2 rounded-full bg-white shadow transition-transform group-hover:scale-125', pull === i && 'scale-125')} />
              </div>
            ))}
        </div>
        <div className="mt-3 w-3.5 shrink-0 border-l-3 border-[#b9c4b8] bg-[#d3dcd1]" />
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span className="first-letter:uppercase">{curbName(leg, flip ? 'right' : 'left')} curb</span>
        <span>{ft(Math.round(width * 10) / 10)} ft curb to curb</span>
        <span className="first-letter:uppercase">{curbName(leg, flip ? 'left' : 'right')} curb</span>
      </div>
    </div>
  )
}
