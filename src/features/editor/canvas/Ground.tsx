import { memo } from 'react'
import type { Site } from '@/lib/types'
import { pathD } from '@/lib/geom'
import { C } from './palette'
import { polyD } from './snap'

/** The neighbourhood as a pale map. The model only reaches so far, so its edges melt into the paper. */
export const Ground = memo(function Ground({ site, uid }: { site: Site; uid: string }) {
  const h = site.half
  const of = (k: string) => site.extras.filter((x) => x.kind === k).map(polyD).join('')
  const big = h * 6
  return (
    <g pointerEvents="none">
      <defs>
        <radialGradient id={`${uid}-edge`} gradientUnits="userSpaceOnUse" cx={0} cy={0} r={h}>
          <stop offset={0.8} stopColor={C.paper} stopOpacity={0} />
          <stop offset={0.99} stopColor={C.paper} stopOpacity={1} />
        </radialGradient>
      </defs>
      <rect x={-h} y={-h} width={h * 2} height={h * 2} fill={C.block} />
      <path d={of('parking')} fill={C.lot} fillRule="evenodd" />
      <path d={of('driveway')} fill={C.driveway} fillRule="evenodd" />
      <path d={of('alley')} fill={C.alley} fillRule="evenodd" />
      <path d={site.buildings.map((b) => pathD(b, true)).join('')} fill={C.building} stroke={C.buildingEdge} strokeWidth={0.5} strokeLinejoin="round" />
      <path d={of('road')} fill={C.otherRoad} fillRule="evenodd" />
      <path d={site.road.map(polyD).join('')} fill={C.asphalt} fillRule="evenodd" stroke={C.curb} strokeWidth={1.4} strokeLinejoin="round" />
      {/* outlined first and filled after, so pieces that touch read as one island */}
      <path d={of('median')} fill="none" stroke={C.curb} strokeWidth={1.8} strokeLinejoin="round" />
      <path d={of('median')} fill={C.planted} />
      <path d={`M${-big} ${-big}H${big}V${big}H${-big}ZM${-h} ${-h}V${h}H${h}V${-h}Z`} fill={C.paper} />
      <circle r={h * 3} fill={`url(#${uid}-edge)`} />
    </g>
  )
})
