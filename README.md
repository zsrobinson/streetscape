# Streetscape

Sketch safer streets on top of real intersections in Baltimore. Find any of the city's 9,700
intersections, see how the street is laid out today over a current aerial photo, then narrow lanes,
add bike and bus lanes, bump out corners, mark crosswalks and reclaim pavement, with crossing
distances updating as you go. A design lives entirely in its link, so sharing one is copying the
address.

Try it: https://streetscape.zsrobinson.com

![A proposal drawn over the aerial photo](docs/proposed-photo.jpg)

## What you can do

- **Find a place** by street names, by neighborhood or on the map.
- Switch between **Today** and **Proposed**, or **Compare** them with a slider, over the photo or as a
  clean plan.
- Tap a street to edit its lanes. Drag the lines between lanes to resize them.
- Tap a corner to add a **bump-out**, or **draw an area** to reclaim pavement anywhere.
- Ask for a **suggested design**: shorter crossings, room for bikes, slower cars or better buses.
- Correct what the data got wrong about today's street. Each street says how sure its layout is and
  what that rests on.
- Print a one-page sheet, save a picture, or copy the link.

![Editing one street in the plan view](docs/editing-plan.jpg)

## How it works

There is no server. Everything known about each intersection is worked out ahead of time into one
small JSON file, and the app is a static single page. The aerial photo is streamed from the State of
Maryland's own tile cache.

**Where today's street comes from** (`tools/`, Python). For every intersection, `tools/bake.py`:

1. Finds the streets that meet there, and the curb-to-curb roadway, from the city's street and
   pavement data (`junctions.py`).
2. Fits a line to each curb and a curve to each corner.
3. Straightens each street into a strip of photo and looks for painted lines (`paint.py`) and parked
   and moving vehicles (`cars.py`, an off-the-shelf detector for overhead photos).
4. Weighs that against the records (OpenStreetMap lanes and bike lanes, parking meters, state traffic
   counts) to pick the likeliest lane layout, with a probability (`layout.py`, `lanes.py`).
5. Finds painted crosswalks, and which kind, from the photo (`crossings.py`).
6. Puts the close readings in place where there are any (`closeup.py`), then slides the lanes along the street to follow
   the paint and keeps them between the curbs on curves, ends short centre lines where they end, and leaves out lane lines the photo
   does not show (`bend.py`).

Coordinates in the output are feet, x east and y south of the intersection's center.

**The app** (`src/`, React, TypeScript, Tailwind, shadcn/ui). `src/features/explore` is the city map
and search; `src/features/editor` is the drawing, with its rules in `model/`. The shape of the data
is documented in `src/lib/types.ts`.

## How accurate is it?

Every layout starts with an automatic reading. At 2,965 intersections, including nearly every
traffic signal, nearly every place with a bike or bus lane, and the main-road streets the automatic reading was unsure of,
a vision model then read those streets one at a time from the enlarged photo, and that reading is used instead. The app
labels those 10,287 streets "Read up close".

The more complicated of them, some 5,400 at 1,554 intersections, were then compared a second time with the
finished drawing beside the photo, which corrected 776 of them.

Another 2,362 streets the automatic reading was unsure of, mostly on main roads, were then read too: 1,160 were
confirmed, 893 corrected or removed, and 309 stay marked as uncertain because the photo does not show enough.

As an overall check after all that, 100 intersections that no earlier check had used (40 signals, 36 places from that last
round and 24 others, picked at random within each group) were compared with the photo street by street, again by a vision
model:

| Label in the app | Lanes right | Right or nearly | Crosswalk right |
| --- | --- | --- | --- |
| Read up close (269 streets that could be judged) | 85% | 94% | 96% |
| Matches the photo (87) | 90% | 95% | 96% |
| Likely right (32) | 81% | 84% | 97% |
| A guess (9, and 11 more the photo could not settle) | 8 of 9 | 8 of 9 | 17 of 20 |

Six more streets, two of them alleys, were missing from the drawings altogether. "Nearly" means a line a few feet off or a turn
arrow that was missed. Streets read up close are the harder ones: big, divided and signalled. Three earlier checks on
other intersections gave 84%, 86% and 89% for them, so the differences between rounds are partly chance: expect about one
in seven of these streets to have something wrong, and one in twenty to be plainly wrong.

What the last two checks found was then corrected (109 streets), along with a fault in the app that drew some lanes at a
slant near the corner, and about 100 missing streets and entrances at signals were added. The table is from before all
of that.

The automatic reading alone is scored on 217 streets at 60 intersections that were kept out of all fitting:

| | Right | When the app says it is sure |
| --- | --- | --- |
| The whole lane layout: every lane, direction, parking lane and bike lane | 83% | 92% |
| Whether there is a painted crosswalk | 92% | 97% |

A larger test came from the last 400 signals to be read up close. On the 1,434 streets there that the app had labelled
"Matches the photo", the automatic layout agreed with the close reading 94% of the time. On the 263 it was less sure
of, only 60%. Nobody has checked any of this on
the ground. The readings and the checks look at the same photos, so they can share mistakes.

Lane lines land within half a foot of the paint in the typical case. Every street shows how sure its
layout is, and fixing one takes a few taps.

Check it yourself with `python3 tools/evaluate.py test`. `tools/audit.py` checks every intersection in
the city for things that cannot be right, such as lanes against a one-way street.

Known limits:

- The city's curb data dates from 2000 to 2008. Newer bump-outs, plazas and closed lanes are missing
  except at intersections that were read up close, or added in `tools/intersections.json`.
- Some second roadways, slip lanes and streets under viaducts are missing or badly drawn. 31 streets the curb map lacks
  were measured on the photo and added in `tools/new_streets.json`, and about 100 streets and entrances at traffic signals that
  the city has no usable line for were found with OpenStreetMap and added in `tools/more_streets.json`. A few more are
  still missing, mostly where a bridge hides them.
- A street has one width and one layout. Tapers and turn pockets near the corner are not drawn.
- Lanes follow a bend all together, and only where the curbs or enough paint show it. A few sharply curving streets are
  still drawn straight, and a cycle track that runs behind a bus island is not followed.
- An empty curb with no markings may or may not be a parking lane. Those are marked as less certain.

It produces sketches for conversation, not engineering drawings.

## Running it

    pnpm install
    pnpm dev        # http://localhost:5173
    pnpm build      # static site in dist/
    pnpm test

The baked data is in the repository, so none of this needs Python. To rebuild it (about 6 GB of
downloads, and a few hours):

    pip install -r tools/requirements.txt
    python3 tools/fetch.py       # city, state and OpenStreetMap data
    python3 tools/imagery.py     # aerial photos
    python3 tools/cars.py        # vehicles in the photos
    python3 tools/bake.py        # every intersection, or name some: tools/bake.py hudson-st-potomac-st
    python3 tools/audit.py

What was seen in the photos is kept in `tools/.cache/seen`, so later bakes are quick. To improve the
reading, add streets to `tools/truth.json` (`tools/sheets.py` draws them with a ruler), then run
`tools/train.py`, `tools/train_crossings.py`, `tools/train_curbs.py` or
`tools/train_turns.py`.

## Deploying

The site is a Cloudflare Worker that serves static files (`wrangler.jsonc`).

    pnpm build
    pnpm wrangler deploy                  # production
    pnpm wrangler preview --name dev      # https://dev-streetscape.zsrobinson.workers.dev

## Data and credits

- Aerial photos: State of Maryland, MD iMAP, three-inch imagery flown in 2025.
- Curbs, streets, parking meters and neighborhoods: City of Baltimore, Open Baltimore. The curb layer
  states no license.
- Lanes, crossings, signals, stop signs and buildings: © OpenStreetMap contributors, available under
  the Open Database License.
- Traffic counts and bus stops: Maryland Department of Transportation.
- Vehicle detector: Ultralytics YOLO11, trained on DOTA (AGPL-3.0). It is only used while preparing
  the data and is not part of the app.
- Lane widths and bump-out rules follow the NACTO Urban Street Design Guide and Baltimore's Complete
  Streets Manual.
