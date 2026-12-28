import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'

const STYLE = 'https://tiles.openfreemap.org/styles/positron'

/** The page's greens as hex: map styles cannot read CSS variables or oklch. */
export const INK = {
  land: '#e9f4eb',
  park: '#d0ebd5',
  wood: '#c6e5cc',
  water: '#c3dfe4',
  building: '#dcebdf',
  street: '#ffffff',
  edge: '#bfd6c5',
  text: '#5b7265',
  hood: '#4d6b59',
  leaf: '#2f7a4d',
  signal: '#3d9560',
  stop: '#7cc797',
  halo: '#ffffff',
}

/** Shown while the streets load, and instead of them if they never do. */
export const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': INK.land } }] }

const HIDE = /^(landcover_(ice|glacier)|landuse_residential|highway_path|highway-name-path|railway|aeroway|airport|boundary|label_(country|state|city|town|village)|road_shield|highway-shield|waterway_line|water_name)/

function recolour(layer: LayerSpecification): LayerSpecification | null {
  if (HIDE.test(layer.id)) return null
  const l = structuredClone(layer) as LayerSpecification & { paint: Record<string, unknown>; layout: Record<string, unknown> }
  l.paint ??= {}
  const { id, paint } = l
  if (l.type === 'background') paint['background-color'] = INK.land
  else if (id === 'park') paint['fill-color'] = INK.park
  else if (id.startsWith('landcover_wood')) Object.assign(paint, { 'fill-color': INK.wood, 'fill-opacity': 0.7 })
  else if (id === 'water') paint['fill-color'] = INK.water
  else if (id === 'waterway') paint['line-color'] = INK.water
  else if (id === 'building') Object.assign(paint, { 'fill-color': INK.building, 'fill-outline-color': INK.building })
  else if (id === 'road_area_pier') paint['fill-color'] = INK.land
  else if (id === 'road_pier') paint['line-color'] = INK.land
  else if (l.type === 'line' && /casing/.test(id)) paint['line-color'] = INK.edge
  else if (l.type === 'line' && /subtle/.test(id)) paint['line-color'] = INK.street
  else if (l.type === 'line') paint['line-color'] = INK.street
  else if (l.type === 'symbol') Object.assign(paint, { 'text-color': id.startsWith('label') ? INK.hood : INK.text, 'text-halo-color': INK.halo, 'text-halo-width': 1.4 })
  if (id === 'label_other') Object.assign((l.layout ??= {}), { 'text-font': ['Noto Sans Regular'], 'text-transform': 'none', 'text-letter-spacing': 0.02, 'text-size': 12 })
  return l
}

/** OpenFreeMap's quiet grey style, turned green and pared down. */
export async function loadBasemap(signal: AbortSignal): Promise<StyleSpecification> {
  const r = await fetch(STYLE, { signal })
  if (!r.ok) throw new Error(`basemap ${r.status}`)
  const style = (await r.json()) as StyleSpecification
  const layers: LayerSpecification[] = []
  for (const layer of style.layers) {
    const l = recolour(layer)
    if (!l) continue
    // side streets are drawn without an edge; give them one up close
    if (l.id === 'highway_minor' && l.type === 'line')
      layers.push({ ...l, id: 'minor_edge', minzoom: 13.5, paint: { 'line-color': INK.edge, 'line-width': ['interpolate', ['exponential', 1.55], ['zoom'], 13.5, 2.6, 20, 23], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 1] } })
    layers.push(l)
  }
  delete style.sources.ne2_shaded
  return { ...style, layers }
}
