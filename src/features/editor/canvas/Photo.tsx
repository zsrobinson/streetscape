import { memo, useEffect, useRef, useState } from 'react'
import type { Site } from '@/lib/types'
import { tilesFor } from '@/lib/photo'
import type { Camera } from './camera'
import { getTile, wanted, type Loaded } from './tiles'

/** Pixels are a hair larger than their slot, so neighbours overlap and no seam shows between them. */
const LAP = 0.004

/**
 * The aerial photo. A coarse picture of the whole place stays underneath; sharper tiles for what is
 * on screen are laid on top as they arrive, and older ones are only cleared once those are all in.
 */
export const Photo = memo(function Photo({ site, camera, onTrouble }: { site: Site; camera: Camera; onTrouble?: (bad: boolean) => void }) {
  const [tiles, setTiles] = useState<Loaded[]>([])
  const trouble = useRef(onTrouble)
  useEffect(() => {
    trouble.current = onTrouble
  })

  useEffect(() => {
    let live = true
    let run = 0
    const base = new Map<string, Loaded>()
    let top = new Map<string, Loaded>()
    const show = () => live && setTiles([...base.values(), ...[...top.values()].sort((a, b) => a.level - b.level)])

    // a foot and a half of ground to the pixel: a handful of tiles cover the whole neighbourhood
    const h = site.half * 1.5
    const coarse = 12
    for (const t of tilesFor(site, coarse, { x0: -h, y0: -h, x1: h, y1: h }))
      void getTile(site, coarse, t).then((g) => {
        if (g) base.set(g.key, g)
        show()
      })

    const refresh = () => {
      const { size, cam } = camera
      if (!size.w) return
      const mine = ++run
      const m = 60
      const [x0, y0] = camera.toWorld(-m, -m)
      const [x1, y1] = camera.toWorld(size.w + m, size.h + m)
      const { level, list } = wanted(site, cam.k * Math.min(devicePixelRatio, 2), { x0, y0, x1, y1 })
      if (level <= coarse) return
      let left = list.length
      let bad = 0
      let queued = false
      const batch = () => {
        if (queued) return
        queued = true
        requestAnimationFrame(() => {
          queued = false
          show()
        })
      }
      for (const t of list)
        void getTile(site, level, t).then((g) => {
          if (!live) return
          if (g) top.set(g.key, g)
          else bad++
          left--
          if (mine !== run) return
          if (left === 0) {
            const keep = new Set(list.map((x) => `${site.slug}:${x.key}`))
            // wait for the new tiles to be painted before the ones below them go
            if (!bad) setTimeout(() => {
              if (!live || mine !== run) return
              top = new Map([...top].filter(([k]) => keep.has(k)))
              show()
            }, 350)
            trouble.current?.(bad > list.length / 2)
          }
          batch()
        })
    }
    const off = camera.onRest(refresh)
    refresh()
    return () => {
      live = false
      off()
    }
  }, [site, camera])

  return (
    <g pointerEvents="none">
      {tiles.map((t) => (
        <image key={t.key} href={t.src} x={-LAP} y={-LAP} width={1 + 2 * LAP} height={1 + 2 * LAP} preserveAspectRatio="none" transform={`matrix(${t.m.join(' ')})`} />
      ))}
    </g>
  )
})
