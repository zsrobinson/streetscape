import type { Pt } from '@/lib/types'
import { C } from './palette'

/*
 * Pavement markings, drawn in feet with +x pointing the way traffic moves and +y to the driver's right.
 */
interface Mark {
  at: Pt
  /** degrees clockwise from east, the way traffic moves */
  turn: number
  size?: number
  opacity?: number
}
const place = (m: Mark) => `translate(${m.at[0].toFixed(2)} ${m.at[1].toFixed(2)}) rotate(${m.turn.toFixed(2)})${m.size && m.size !== 1 ? ` scale(${m.size})` : ''}`

export function Arrow(m: Mark) {
  return <path transform={place(m)} opacity={m.opacity} fill={C.white} d="M-5.5-.4H1.4V-1.7L6 0 1.4 1.7V.4H-5.5Z" />
}

/** Straight stem bending to the driver's left (or right, mirrored). */
export function TurnArrow({ right, ...m }: Mark & { right?: boolean }) {
  return (
    <g transform={`${place(m)}${right ? ' scale(1 -1)' : ''}`} opacity={m.opacity}>
      <path fill="none" stroke={C.white} strokeWidth={0.8} d="M-5 .8H.6Q2.6 .8 2.6-1.1" />
      <path fill={C.white} d="M.9-.9H4.3L2.6-4Z" />
    </g>
  )
}

/** Goes straight and also turns: a straight arrow with a branch to one side or both. */
export function SplitArrow({ side, ...m }: Mark & { side: 'left' | 'right' | 'both' }) {
  return (
    <g transform={place(m)} opacity={m.opacity}>
      <path fill="none" stroke={C.white} strokeWidth={0.8} d="M-5 0H2.4" />
      <path fill={C.white} d="M2-1.5V1.5L5.4 0Z" />
      {(side === 'both' ? [1, -1] : [side === 'left' ? 1 : -1]).map((y) => (
        <g key={y} transform={`scale(1 ${y})`}>
          <path fill="none" stroke={C.white} strokeWidth={0.8} d="M-4 0H-2.6Q-1 0-1-1.4V-1.7" />
          <path fill={C.white} d="M-2.5-1.5H.5L-1-4Z" />
        </g>
      ))}
    </g>
  )
}

export function BikeMark(m: Mark) {
  return (
    <g transform={place(m)} opacity={m.opacity} fill="none" stroke={C.white} strokeWidth={0.36} strokeLinecap="round" strokeLinejoin="round">
      {/* the bicycle stands across the lane, upright to someone riding toward it */}
      <g transform="translate(-1.8 0)">
        <circle cx={-0.9} cy={-1.35} r={0.95} />
        <circle cx={-0.9} cy={1.35} r={0.95} />
        <path d="M-.9-1.35L.7-.7V.75L-.9 0-.9-1.35M-.9 0L.7-.7M-.9 1.35L1.15.65M.95-1V-.4M1.15.65V1.15" />
      </g>
      <path d="M2.2-1.2L3.4 0 2.2 1.2M3.8-1.2L5 0 3.8 1.2" strokeWidth={0.5} />
    </g>
  )
}

const LETTERS: Record<string, Pt[][]> = {
  B: [[[0, 0], [0, 1], [0.7, 1], [0.95, 0.88], [0.95, 0.66], [0.7, 0.53], [0, 0.53]], [[0.7, 0.53], [1, 0.4], [1, 0.13], [0.72, 0], [0, 0]]],
  U: [[[0, 1], [0, 0.18], [0.22, 0], [0.78, 0], [1, 0.18], [1, 1]]],
  S: [[[1, 0.86], [0.78, 1], [0.22, 1], [0, 0.86], [0, 0.66], [0.22, 0.54], [0.78, 0.46], [1, 0.34], [1, 0.14], [0.78, 0], [0.22, 0], [0, 0.14]]],
}
const word = (text: string, w: number, h: number, gap: number) => {
  const full = text.length * w + (text.length - 1) * gap
  return [...text]
    .flatMap((ch, i) => LETTERS[ch].map((line) => 'M' + line.map(([u, v]) => `${((v - 0.5) * h).toFixed(2)} ${(u * w + i * (w + gap) - full / 2).toFixed(2)}`).join('L')))
    .join('')
}
const BUS = word('BUS', 1.7, 7, 0.8)
export function BusMark(m: Mark) {
  return <path transform={place(m)} opacity={m.opacity} d={BUS} fill="none" stroke={C.white} strokeWidth={0.62} strokeLinejoin="round" strokeLinecap="round" />
}

const CARS = ['#dfe5e1', '#c3cdc8', '#aebbb5', '#b9c9d3', '#d8cfc4']
export function Car({ tone, ...m }: Mark & { tone: number }) {
  return (
    <g transform={place(m)} opacity={m.opacity}>
      <rect x={-7.4} y={-2.9} width={14.8} height={5.8} rx={1.9} fill={C.ink} opacity={0.18} transform="translate(.35 .45)" />
      <rect x={-7.4} y={-2.9} width={14.8} height={5.8} rx={1.9} fill={CARS[tone % CARS.length]} />
      <path d="M2.2-2.3Q3.6 0 2.2 2.3L.4 1.9V-1.9ZM-5.2-2.1Q-6 0-5.2 2.1L-3.8 1.8V-1.8Z" fill="#5f6d69" />
    </g>
  )
}

export function Tree({ at, r }: { at: Pt; r: number }) {
  return (
    <g transform={`translate(${at[0].toFixed(2)} ${at[1].toFixed(2)})`}>
      <circle r={r} cx={r * 0.12} cy={r * 0.16} fill={C.ink} opacity={0.14} />
      <circle r={r} fill={C.plantedDark} />
      <circle r={r * 0.6} cx={-r * 0.2} cy={-r * 0.22} fill={C.planted} opacity={0.75} />
    </g>
  )
}
