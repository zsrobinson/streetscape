import type { Crosswalk, Leg, Site, Strip } from '../../../lib/types.ts'
import { DIET_LIMIT, kind, limits, moving } from '../../../lib/lanes.ts'
import { bound, ft } from './names.ts'

export interface Check {
  /** 'fix': this would not work as drawn. 'mind': it works, but there is a better way. */
  level: 'fix' | 'mind'
  text: string
  /** the strip it is about */
  at?: number
}

/** Problems with a layout, in plain words, after NACTO's Urban Street and Urban Bikeway design guides. */
export function check(leg: Leg, strips: Strip[], today: Strip[], xw: Crosswalk = 'none', control: Site['control'] = null): Check[] {
  const out: Check[] = []
  const lanes = strips.map((s, i) => ({ s, i })).filter(({ s }) => moving(s))

  strips.forEach((s, i) => {
    const l = limits(s)
    if (s.w >= l.min - 0.05) return
    const name = kind(s.k).label.toLowerCase()
    const why = {
      drive: `Cars and trucks need ${l.min} ft, and 10 is better.`,
      turn: 'Give it 9 or 10 ft.',
      bus: 'Buses are 8.5 ft wide before the mirrors. Give them 10 to 12 ft.',
      bike: `Riders need ${l.min} ft to stay clear of the curb and of cars.`,
      parking: 'Parked cars need 7 ft or they stick out into the next lane.',
      buffer: 'Under 2 ft there is no room for posts.',
      median: 'People need 6 ft to wait safely with a stroller or a bike.',
      walk: 'Too thin to build. Give it 2 ft or more.',
      rail: 'One track needs 11 ft.',
    }[s.k]
    const hard = moving(s) || s.k === 'bike'
    out.push({ level: hard ? 'fix' : 'mind', text: `This ${name} is ${ft(s.w)} ft. ${why}`, at: i })
  })

  if (!lanes.length) out.push({ level: 'mind', text: 'No travel lanes, so this street is closed to cars here.' })
  else if (!leg.flow) {
    for (const d of ['in', 'out'] as const)
      if (!lanes.some(({ s }) => s.k !== 'turn' && (s.d === d || s.d === 'both')))
        out.push({ level: 'fix', text: `There is no ${bound(leg, d)} travel lane, and this street runs both ways.` })
    const firstOut = lanes.find(({ s }) => s.d === 'out')
    const wrong = lanes.findLast(({ s }) => s.d === 'in')
    if (firstOut && wrong && firstOut.i < wrong.i) out.push({ level: 'fix', text: 'Lanes in opposite directions are crossed over. Traffic should keep right.', at: wrong.i })
  } else {
    const against = lanes.find(({ s }) => s.d !== leg.flow)
    if (against) out.push({ level: 'fix', text: `This street is one way, ${bound(leg, leg.flow)}. A lane here points against it.`, at: against.i })
  }

  strips.forEach((s, i) => {
    if (s.k === 'drive' && s.d !== 'both' && s.w > 12.05) out.push({ level: 'mind', text: `This travel lane is ${ft(s.w)} ft wide, as wide as a highway lane or more. Extra width invites speeding.`, at: i })
    if (s.k === 'bike') {
      const beside = [strips[i - 1], strips[i + 1]]
      if (beside.some((x) => x?.k === 'parking') && s.w < 6 && s.w >= 5) out.push({ level: 'mind', text: 'This bike lane is within reach of opening car doors. A 3 ft buffer or a 6 ft lane helps.', at: i })
      const fast = (leg.speed ?? 0) >= 30 || (leg.aadt?.n ?? 0) > 6000
      if (fast && beside.some((x) => x && moving(x))) out.push({ level: 'mind', text: 'Only paint separates this bike lane from busy traffic. A buffer with posts would protect it.', at: i })
    }
    if (s.k === 'parking' && strips[i - 1] && strips[i + 1]) {
      const l = strips.slice(0, i).some(moving)
      const r = strips.slice(i + 1).some(moving)
      if (l && r) out.push({ level: 'fix', text: 'This parking has traffic on both sides. Move it toward a curb.', at: i })
    }
  })

  const n = strips.filter((s) => s.k === 'drive').length
  const was = today.filter((s) => s.k === 'drive').length
  if (!leg.flow && was >= 4 && n < was && leg.aadt && leg.aadt.n > DIET_LIMIT)
    out.push({ level: 'mind', text: `This street carries about ${(Math.round(leg.aadt.n / 100) * 100).toLocaleString('en-US')} vehicles a day. Fewer than four lanes usually works up to 20,000.` })
  if (xw !== 'none' && control !== 'signal' && !leg.stop && n >= 4 && !strips.some((s) => s.k === 'median' || s.isle))
    out.push({ level: 'mind', text: `People would cross ${n} lanes here with no signal or stop sign. Paint alone is not enough: add a refuge island, or ask for a signal.` })
  // two lanes with the same trouble need saying once
  return out.filter((c, i) => out.findIndex((d) => d.text === c.text) === i)
}
