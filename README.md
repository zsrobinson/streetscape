# Streetscape

Redesign real Baltimore intersections in plan view, over a current aerial photo.
Live at https://streetscape.zsrobinson.com

## How it works

- `tools/bake.py` pulls the City of Baltimore edge-of-pavement polygons and street
  centerlines plus the State of Maryland six-inch aerial photo for each entry in
  `tools/intersections.json`, and derives the model the editor starts from: a clean
  curb line, legs, and corners with fitted tangent lines. Output goes to
  `public/data/*.json` and `public/photo/*.jpg`. Coordinates are local feet
  (x east, y south of the intersection centre), from Maryland State Plane (EPSG:2248).
- The editor (`src/`) draws that model as SVG and layers a design on top. A design is a
  list of items: parametric corner bump-outs and freeform reclaimed areas. Every item
  has a `built` flag: built items are corrections to out-of-date city data and show in
  the Today view; the rest are the proposal.
- The whole design lives in the URL hash, so a link is a saved plan.

## Working on it

    pnpm install
    pnpm dev                                   # editor at localhost:5173
    python3 tools/bake.py [slug ...]           # rebuild data (needs shapely); downloads cache in tools/.cache
    pnpm build && pnpm preview --port 4173
    python3 tools/shot.py http://localhost:4173 /tmp/shots     # scripted walkthrough, desktop and phone
    python3 tools/peek.py <url> out.png [phone] [today] [plan] # one screenshot of any state

## Deploying

Static assets on a Cloudflare Worker named `streetscape`. `tools/deploy.mjs manifest`
prints the asset manifest for an upload session and `tools/deploy.mjs upload` sends the
files. Once the repo is on GitHub this should move to Workers Builds or `wrangler deploy`.

## Data notes

- Curb polygons: 73% dated April 2000, 26% March 2008. Good where nothing was rebuilt.
- Aerial photo: 2025 for Baltimore City. Use the ImageServer `exportImage` endpoint;
  the MapServer `export` endpoint intermittently returns blank images.
- The city's curb layer has no licence stated. The state imagery asks for acknowledgement.
