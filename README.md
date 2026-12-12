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

- Lanes, crossings, signals, stop signs and bus stops come from OpenStreetMap (ODbL, credit
  required). Lane layouts are a first guess from its tags plus typical widths (`src/lanes.ts`).
- Traffic volumes come from the state's annual average daily traffic layer and feed the
  four-lanes-to-three rule. Building outlines in the plan view come from OpenStreetMap.
- `tools/paint.py` reads paint off the photo with plain image processing: each street is
  resampled into a straight strip, then column and row statistics find the yellow centre line
  (used to split the two directions), other painted lines (shown as snap guides when a street
  is selected) and crosswalks at the mouth of each street. Full lane layouts from white lines
  are behind `PAINT_LANES=1` because they are not reliable yet. `tools/annotate.py` makes a
  gridded photo for reading conditions by eye.
- A design keeps corrections to today's street (`today`, and items marked built) apart from
  the proposal (`plan`), so corrections could later be saved per intersection and shared.
- Curb polygons: 73% dated April 2000, 26% March 2008. Good where nothing was rebuilt.
- Aerial photo: the state's three-inch 2025 flight (`ThreeInch/MD_ThreeInchImagery`), twice as
  sharp as the six-inch service. Use the ImageServer `exportImage` endpoint; the MapServer
  `export` endpoint intermittently returns blank images. Six-inch flights back to 2010 are
  also served, which would allow a then-and-now slider.
- Crash data was not reachable: the state's open-data crash table now requires a login.
- The city's curb layer has no licence stated. The state imagery asks for acknowledgement.

## Where this stands (parked 12 December 2026)

Working: six Baltimore intersections with curbs, lanes, crosswalks, traffic counts and a 2025
three-inch photo; editing lanes, crosswalks, bump-outs and drawn areas on the map; Today and
Proposed views; a rule-based suggested design; designs saved in the link.

Not done, roughly in the order they matter:

1. A printable before-and-after sheet, which is the thing to hand to a DOT.
2. Detecting painted areas (bump-outs, plazas) by colour, and reliable lane layouts from white
   lines (`PAINT_LANES=1` shows the current state).
3. Bump-outs on corners the fitter does not recognise; today those need the draw tool.
4. Picking any intersection in the city rather than the six in `tools/intersections.json`.
5. Saving corrections and designs per intersection (accounts, a shared dataset).
6. Touch dragging has not been tried on a real phone.

Open questions: the city's curb layer states no licence; no usable crash data was found.
Deploys so far were direct uploads from an agent session, so set up `wrangler deploy` or
Workers Builds before the next change.
