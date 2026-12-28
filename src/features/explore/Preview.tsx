import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'

/*
 * A small piece of the State of Maryland's aerial photo, centred on a point. Same tile cache as src/lib/photo.ts, which
 * places tiles in a site's local feet; here there is only a longitude and latitude, so this works in web mercator.
 */
const HOST = 'https://mdgeodata.md.gov/imagery/rest/services/ThreeInch/MD_ThreeInchImagery/MapServer/tile'
const TOP = 2445.9849051255187
const ORIGIN = [-20037700, 30241100] as const
const SIZE = 512
const EARTH = 6378137

interface Props {
  lon: number
  lat: number
  /** size on screen in CSS pixels, used for its shape and to pick sharp enough tiles. It stretches to its container. */
  w: number
  h: number
  /** how much ground the width covers */
  feet?: number
  className?: string
}

function tiles({ lon, lat, w, h, feet = 330 }: Props) {
  const rad = (lat * Math.PI) / 180
  const x = (EARTH * lon * Math.PI) / 180
  const y = EARTH * Math.log(Math.tan(Math.PI / 4 + rad / 2))
  const wide = (feet * 0.3048) / Math.cos(rad)
  const tall = (wide * h) / w
  const x0 = x - wide / 2
  const y0 = y + tall / 2
  // photos carry more detail than a thumbnail can use, so stop short of full density on sharp screens
  const res = wide / (w * Math.max(1.3, Math.min(window.devicePixelRatio || 1, 1.6)))
  const level = Math.max(8, Math.min(15, Math.ceil(Math.log2(TOP / res) - 0.4)))
  const step = (TOP / 2 ** level) * SIZE
  const out: { url: string; left: number; top: number; width: number; height: number }[] = []
  for (let r = Math.floor((ORIGIN[1] - y0) / step); r <= Math.floor((ORIGIN[1] - y0 + tall) / step); r++)
    for (let c = Math.floor((x0 - ORIGIN[0]) / step); c <= Math.floor((x0 + wide - ORIGIN[0]) / step); c++)
      out.push({
        url: `${HOST}/${level}/${r}/${c}`,
        left: ((ORIGIN[0] + c * step - x0) / wide) * 100,
        top: ((y0 - ORIGIN[1] + r * step) / tall) * 100,
        width: (step / wide) * 100,
        height: (step / tall) * 100,
      })
  return out
}

/** The photo is decoration: the name next to it says what it shows. */
export default function Preview(props: Props) {
  const { lon, lat, w, h, feet, className } = props
  const list = useMemo(() => tiles({ lon, lat, w, h, feet }), [lon, lat, w, h, feet])
  const [seen, setSeen] = useState<Record<string, true>>({})
  return (
    <div aria-hidden className={cn('relative overflow-hidden bg-accent', className)} style={{ aspectRatio: `${w} / ${h}` }}>
      {list.map((t) => (
        <img
          key={t.url}
          src={t.url}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onLoad={() => setSeen((s) => ({ ...s, [t.url]: true }))}
          className="absolute max-w-none transition-opacity duration-300 select-none motion-reduce:transition-none"
          // the sliver of overlap hides hairline seams between tiles
          style={{ left: `${t.left}%`, top: `${t.top}%`, width: `${t.width + 0.3}%`, height: `${t.height + 0.3}%`, opacity: seen[t.url] ? 1 : 0 }}
        />
      ))}
    </div>
  )
}
