# Streetscape

Sketch safer streets on top of real intersections. Pick an intersection, see it as it is today
over a current aerial photo, then narrow lanes, add bike and bus lanes, bump out corners, mark
crosswalks and reclaim pavement, with crossing distances updating as you go. A design lives
entirely in its link, so sharing one is copying the address.

Try it: https://streetscape.zsrobinson.com

![A proposal for W 26th St and N Howard St drawn over the aerial photo](docs/proposed-photo.jpg)

It currently covers six intersections in Baltimore, Maryland, chosen to stress different
shapes: a plain four-way, a closed slip lane, a skewed arterial, a median-divided street, a
painted plaza and a wide street with bus lanes.

## What you can do

- Switch between **Today** and **Proposed**, and between the **photo** and a clean **plan** drawing.
- Tap a street to edit its lanes: travel, turn, parking, bike, bus, buffer and median, each with
  a width and direction. Drag the lines between lanes on the map to resize them.
- Tap a corner to add a **bump-out**, then drag its depth, length and radius. It can be paint
  and posts, concrete or planted.
- **Draw an area** to reclaim pavement anywhere. Two taps on the same curb follow the curb.
- Set each crosswalk's style and drag its ends to where it meets the curb.
- Mark anything as **already on the street**, for places where the public data is out of date.
- **Suggest a design** for a rule-based starting point: lanes no wider than they need to be,
  the freed width given to bike lanes or buffers, high-visibility crosswalks, and bump-outs
  wherever there is a parking lane to take the space from.
- Lay **your own photo** over the map and line it up by hand. It stays in your browser.

![Editing the lanes of one street in the plan view](docs/editing-plan.jpg)

## How it works

There is no server and no machine-learned model. Everything is prepared ahead of time into
static files, and the editor is a single-page app.

**Preparation** (`tools/bake.py`, Python). For each entry in `tools/intersections.json` it:

1. Pulls the city's edge-of-pavement polygons and street centrelines, and dissolves them into
   one roadway shape with a clean curb line.
2. Finds the legs of the intersection and fits each corner (two tangent lines and a radius), so
   bump-outs can be described by a few numbers instead of drawn freehand.
3. Reads lane counts, one-way directions, bike and bus lanes, crossings, signals, stop signs,
   bus stops and building outlines from OpenStreetMap, and traffic volumes from the state.
4. Downloads the state's three-inch aerial photo for the same square.
5. Reads paint off that photo with plain image processing (`tools/paint.py`): each street is
   resampled into a straight strip, so lane lines run straight down it and crosswalk bars
   straight across, and both appear as peaks in simple column and row statistics.

Everything is in local feet (x east, y south of the intersection centre), projected from
Maryland State Plane (EPSG:2248). Output goes to `public/data/*.json` and `public/photo/*.jpg`.

**Editor** (`src/`, React and TypeScript, drawn as SVG). A street is a list of strips laid
across it from curb to curb. A design is a list of items (parametric bump-outs and freeform
areas) plus per-street changes, kept in two layers: corrections to the street as it is today,
and the proposal. The whole thing is encoded into the URL hash.

| File | What is in it |
| --- | --- |
| `src/geom.ts` | Bump-out geometry, crossing lines and distances, curb following |
| `src/lanes.ts` | Lane kinds and widths, the first-guess layout, the suggestion rules |
| `src/Canvas.tsx` | The map: pan and zoom, hit testing, drag handles, drawing |
| `src/Lanes.tsx` | Drawing lanes, lane lines and crosswalks |
| `src/Panel.tsx`, `src/LegPanel.tsx` | The side panel for the site, an item, or a street |
| `src/store.ts` | Undo history and the link encoding |

## How good is the starting point?

Honestly: uneven. Curbs are accurate where nothing has been rebuilt, but the city's curb data
dates from 2000 and 2008, so newer bump-outs, plazas and closed lanes are missing. Lane layouts
are a first guess from OpenStreetMap tags, typical widths and the centre line found in the
photo, and need checking against the photo. Three of the six sites (W 26th St and N Howard St, Remington Ave and W 27th St, Belair Rd and
White Ave) have conditions that were read from the photo by hand and stored in
`tools/intersections.json`. The Today view exists so people can fix the rest.

## Running it

    pnpm install
    pnpm dev                  # http://localhost:5173
    pnpm build                # static site in dist/

Rebuilding the data needs Python 3 with `shapely`, `pyproj`, `numpy` and `pillow`:

    python3 tools/bake.py             # all intersections; downloads are cached in tools/.cache
    python3 tools/bake.py howard26    # just one

To add an intersection, add an entry to `tools/intersections.json` with the two street names
as they appear in the city's centreline layer, then run the bake.

Other tools: `tools/annotate.py` writes a gridded, labelled photo for reading conditions by
eye; `tools/shot.py`, `tools/peek.py` and `tools/walk*.py` drive the built app in headless
Chrome (Playwright; set `CHROME` to your browser's path) and save screenshots.

`dist/` can be hosted anywhere that serves static files. `wrangler.jsonc` is set up for
Cloudflare Workers: `pnpm build && npx wrangler deploy`.

## Status

This is an early prototype. Not done yet, roughly in the order it matters:

1. A printable before-and-after sheet to hand to a transportation department.
2. Detecting painted bump-outs and plazas by colour, and reliable lane layouts from white
   lines (`PAINT_LANES=1 python3 tools/bake.py` shows the current state of the latter).
3. Bump-outs on corners the fitter does not recognise; today those need the draw tool.
4. Any intersection in the city, not a fixed list.
5. Saving corrections and designs per intersection, so fixes can be shared.
6. Touch dragging has not been tested on a real phone.

It produces sketches for conversation, not engineering drawings.

## Data and credits

- Aerial photos: State of Maryland, MD iMAP, three-inch imagery flown in 2025.
- Curbs and street centrelines: City of Baltimore, Open Baltimore. The curb layer states no
  licence.
- Lanes, crossings, signals, stop signs, bus stops and buildings: © OpenStreetMap contributors,
  available under the Open Database License.
- Traffic volumes: Maryland Department of Transportation, annual average daily traffic.
- The lane widths and bump-out rules are informed by the NACTO Urban Street Design Guide and
  Baltimore's Complete Streets Manual.
