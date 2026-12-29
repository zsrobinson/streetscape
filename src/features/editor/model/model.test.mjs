import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { check } from './checks.ts'
import { makeFrame, at, locate, crossingAt } from './frame.ts'
import { bumpClash, bumpDepth, cornerSide, newBump, outline } from './items.ts'
import { frames, headline, measure, stats } from './metrics.ts'
import { presets, todayOptions } from './presets.ts'
import { GOALS, suggest } from './suggest.ts'
import { dragLine, fit, insertStrip, legView, legWidth, limits, moveStrip, moving, quickAdd, removeStrip, setKind, setWidth, total, KINDS } from '../../../lib/lanes.ts'
import { crossingParts, polyArea } from '../../../lib/geom.ts'
import { decode, encode, pack, tidy } from '../../../lib/store.ts'

const DIR = new URL('../../../../public/data/s/', import.meta.url)
const files = fs.readdirSync(DIR)
const step = Math.max(1, Math.floor(files.length / 700))
const sites = files.filter((_, i) => i % step === 0).map((f) => JSON.parse(fs.readFileSync(new URL(f, DIR), 'utf8')))
const D = (d, w = 10) => ({ k: 'drive', w, d })
const P = (w = 8) => ({ k: 'parking', w })
const leg = (width, over = {}) => ({ id: 0, name: 'Test St', dir: [0, -1], lo: -width / 2, hi: width / 2, flow: null, median: null, aadt: null, cls: null, speed: 25, stop: false, ...over })

const adds = (strips, width, where) => assert.ok(Math.abs(total(strips) - width) < 0.101, `${where}: ${total(strips)} is not ${width}`)
const valid = (l, strips, where) => {
  adds(strips, legWidth(l), where)
  for (const s of strips) assert.ok(s.w >= limits(s).min - 0.001, `${where}: ${s.k} is ${s.w} ft`)
  if (l.flow) for (const s of strips) if (moving(s)) assert.equal(s.d, l.flow, `${where}: a lane against one-way traffic`)
  if (!l.flow) for (const d of ['in', 'out']) assert.ok(strips.some((s) => moving(s) && (s.d === d || s.d === 'both')), `${where}: no lane ${d}`)
}

test('fit fills the street exactly, or says it cannot', () => {
  for (let w = 20; w < 90; w += 0.3) {
    const width = Math.round(w * 10) / 10
    const s = fit([P(), D('in'), D('out'), P()], width)
    if (width < 32) assert.equal(s, null)
    else adds(s, width, `width ${width}`)
  }
})

test('edits never change the total', () => {
  const l = leg(48)
  let s = [P(), D('in', 16), D('out', 16), P()]
  const width = total(s)
  const kinds = KINDS.map((k) => k.id)
  let seed = 7
  const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n
  for (let n = 0; n < 3000; n++) {
    const i = rnd(s.length)
    const e = [
      () => setWidth(s, i, Math.max(1, s[i].w + (rnd(7) - 3) / 2)),
      () => quickAdd(s, kinds[rnd(kinds.length)], l),
      () => (s.length > 3 ? removeStrip(s, i) : { ok: false }),
      () => setKind(s, i, kinds[rnd(kinds.length)], null),
      () => ({ ok: true, strips: moveStrip(s, i, rnd(s.length)) }),
      () => (i < s.length - 1 ? { ok: true, strips: dragLine(s, i, rnd(300) / 10) } : { ok: false }),
    ][rnd(6)]()
    if (!e.ok) continue
    s = e.strips
    adds(s, width, `step ${n}`)
    assert.ok(s.every((x) => x.w > 0), `step ${n}: ${JSON.stringify(s)}`)
  }
})

test('insert explains itself when there is no room', () => {
  const e = insertStrip([D('in', 9.5), D('out', 9.5)], 1, { k: 'bus', d: 'in' })
  assert.equal(e.ok, false)
  assert.match(e.why, /needs 10 ft/)
})

test('four lanes become three only where traffic allows', () => {
  const four = [P(), D('in'), D('in'), D('out'), D('out'), P()]
  const quiet = presets(leg(56, { aadt: { n: 12000 } }), four).find((p) => p.id === 'diet')
  assert.ok(quiet && !quiet.mind && /12,000/.test(quiet.why))
  const loud = presets(leg(56, { aadt: { n: 30000 } }), four).find((p) => p.id === 'diet')
  assert.match(loud.mind, /30,000/)
  assert.doesNotMatch(presets(leg(56), four).find((p) => p.id === 'diet').why, /carries/)
})

test('lanes run back to a distant crosswalk the way the street runs, not its first few inches', () => {
  const line = [[2, 0], [0.8, -4], [0, -30], [0, -150]]
  const l = { ...leg(40), exit: [0, 0], line, run: 150, cross: [[-20, 80], [20, 80]] }
  const f = makeFrame(l)
  const c = crossingAt(f, 0)
  const [x, y] = at(f, c, 0)
  assert.ok(Math.abs(y - 80) < 2, `the middle lane meets the crosswalk at ${y}`)
  assert.ok(Math.abs(x - 7) < 2.5, `carried 80 feet back it is at ${x}`)
  assert.deepEqual(at(f, 0, 0), line[0])          // feet up the street still count from the mouth
  assert.ok(Math.abs(f.end - 151) < 2)
})

test('a refuge splits the crossing', () => {
  assert.deepEqual(crossingParts([0, 0], [40, 0], [], [[17, 23]]), [17, 17])
  const l = { ...leg(40), exit: [0, 0], line: [[0, 0], [0, -150]], run: 150, cross: [[-20, -10], [20, -10]] }
  const f = makeFrame(l)
  const m = measure(f, [D('in', 17), { k: 'median', w: 6, isle: 24 }, D('out', 17)], [])
  assert.deepEqual(m.parts.map(Math.round), [17, 17])
  assert.equal(m.seconds, 5)
  const w = measure(f, [{ k: 'walk', w: 5 }, D('in', 15), D('out', 20)], [])
  assert.deepEqual(w.parts.map(Math.round), [35])
})

test('a crossing is measured between the curbs, even where its ends reach past them', () => {
  const l = { ...leg(40), exit: [0, 0], line: [[0, 0], [0, -150]], run: 150, cross: [[-20, -10], [20, -10]] }
  const f = makeFrame(l)
  const strips = [D('in', 20), D('out', 20)]
  const road = (w) => [{ outer: [[-w / 2, -60], [w / 2, -60], [w / 2, 60], [-w / 2, 60]], holes: [] }]
  assert.deepEqual(measure(f, strips, [], road(26)).parts.map(Math.round), [26])
  assert.deepEqual(measure(f, strips, [], road(60)).parts.map(Math.round), [40])
})

test('frames measure back what they place', () => {
  const l = { ...leg(40), exit: [0, 0], line: [[0, 0], [10, -80], [40, -150]], run: 150, cross: [[-20, -10], [20, -14]] }
  const f = makeFrame(l)
  for (const [s, o] of [[20, 5], [60, -12], [120, 8]]) {
    const q = locate(f, at(f, s, o))
    assert.ok(Math.abs(q.s - s) < 1.5 && Math.abs(q.o - o) < 0.6, JSON.stringify([s, o, q]))
  }
})

test('checks say what is wrong', () => {
  const l = leg(40, { flow: 'in' })
  assert.ok(check(l, [D('out', 20), D('in', 20)], []).some((c) => /one way/.test(c.text)))
  const two = leg(40)
  assert.ok(check(two, [D('in', 20), D('in', 20)], []).some((c) => /no southbound|no northbound/.test(c.text)))
  assert.ok(check(two, [D('out', 20), D('in', 20)], []).some((c) => /crossed over/.test(c.text)))
  assert.ok(check(two, [{ k: 'bike', w: 4, d: 'in' }, D('in', 18), D('out', 18)], []).some((c) => /4 ft/.test(c.text)))
  assert.deepEqual(check(two, [P(), D('in', 12), D('out', 12), P()], []), [])
})

test(`presets and suggestions hold on ${sites.length} real intersections`, () => {
  const seen = {}
  let changed = 0
  for (const site of sites) {
    for (const l of site.legs) {
      const where = `${site.slug} leg ${l.id}`
      for (const p of presets(l, l.strips)) {
        valid(l, p.strips, `${where} ${p.id}`)
        if (l.median) assert.notEqual((l.median === 'left' ? p.strips[0] : p.strips.at(-1)).k, 'bike', `${where}: bikes against the median`)
        seen[p.id] = (seen[p.id] ?? 0) + 1
      }
      for (const s of todayOptions(l, l.strips)) valid(l, s, `${where} today`)
    }
    for (const g of GOALS) {
      const o = suggest(site, { items: site.seed }, g.id)
      if (!o.empty) changed++
      for (const l of site.legs) if (o.design.plan?.[l.id]?.strips) valid(l, o.design.plan[l.id].strips, `${site.slug} ${g.id}`)
      for (const it of o.design.items) {
        const out = outline(site, it)
        assert.ok(out && polyArea(out.poly) > 0 && out.poly.flat().every(Number.isFinite), `${site.slug}: bad bump-out`)
        if (it.kind !== 'bump') continue
        const c = site.corners[it.corner]
        for (const [id, d] of [[c.legA, it.dA], [c.legB, it.dB]]) {
          const f = makeFrame(site.legs[id])
          assert.equal(bumpClash(legView(site.legs[id], o.design, 'proposed').strips, cornerSide(site, c.id, f), d), null, `${site.slug}: bump-out in a lane`)
        }
      }
      const s = stats(site, o.design)
      assert.ok(Number.isFinite(s.shorter), site.slug)
      headline(s)
    }
  }
  console.log('presets offered', seen, 'suggestions', changed, 'of', sites.length * GOALS.length)
})

test('no suggestion makes a crossing longer', () => {
  let bad = 0
  for (const site of sites) for (const g of GOALS) {
    const s = stats(site, suggest(site, { items: site.seed }, g.id).design)
    for (const l of s.legs) if (l.next.longest > l.now.longest + 0.3) bad++
  }
  assert.equal(bad, 0)
})

test('designs survive the trip through a link', async () => {
  let longest = 0
  for (const site of sites.slice(0, 300)) {
    const d = suggest(site, { items: site.seed }, 'all').design
    d.today = { 0: { strips: site.legs[0].strips, xw: 'lines', cross: site.legs[0].cross, ok: true } }
    d.items.push({ kind: 'area', id: 'x', pts: [[1, 2], [3.4, 5.6], [-7.1, 8]], finish: 'planted', color: 2, built: true })
    const link = await encode(d)
    longest = Math.max(longest, link.length)
    assert.match(link, /^z1\.[\w-]+$/)
    const back = await decode(link)
    assert.deepEqual(pack(back), pack(d))
    assert.deepEqual(back.plan ?? {}, JSON.parse(JSON.stringify(d.plan)))
    assert.deepEqual(tidy(back, site), back)
  }
  console.log('longest link', longest)
})

test('old links still open', async () => {
  const old = (v) => btoa(JSON.stringify(v)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const bump = { kind: 'bump', id: 'a', corner: 1, dA: 7, dB: 7, lA: 24, lB: 24, r: 10, finish: 'paint', color: 0, built: false }
  assert.deepEqual(await decode(old([bump])), { items: [bump] })
  const full = { items: [bump], today: { 0: { xw: 'ladder' } }, plan: { 1: { strips: [D('in')] } } }
  assert.deepEqual(await decode(old(full)), full)
  assert.equal(await decode('not a design'), null)
  assert.equal(await decode('z1.!!!'), null)
  assert.deepEqual(await decode(''), { items: [] })
})

test('bump-outs take the parking lane and no more', () => {
  assert.equal(bumpDepth([P(8), D('in'), D('out')], 'left'), 8)
  assert.equal(bumpDepth([P(8), D('in'), D('out')], 'right'), 0)
  assert.equal(bumpClash([P(8), D('in', 10)], 'left', 8), null)
  assert.match(bumpClash([P(8), D('in', 10)], 'left', 12).text, /4 ft into the travel lane/)
  assert.equal(bumpDepth([{ k: 'buffer', w: 9 }, { k: 'bike', w: 5, d: 'in' }, D('in')], 'left'), 9)
  assert.equal(bumpDepth([P(7), { k: 'buffer', w: 3 }, { k: 'bike', w: 5, d: 'in' }, D('in')], 'left'), 7)
  assert.match(bumpClash([{ k: 'bike', w: 6, d: 'in' }, D('in')], 'left', 3).text, /bike lane/)
  assert.equal(newBump(0, { dA: 0, dB: 0 }).r, 5)
  assert.ok(crossingAt && frames)
})

test('light rail tracks keep their width and are no place to wait', () => {
  const strips = [{ k: 'drive', w: 10, d: 'in' }, { k: 'rail', w: 24 }, { k: 'drive', w: 10, d: 'out' }]
  const l = { ...leg(44), exit: [0, 0], line: [[0, 0], [0, -150]], run: 150, cross: [[-22, -10], [22, -10]] }
  for (const e of [setWidth(strips, 0, 9), insertStrip(strips, 0, { k: 'buffer' }), removeStrip(strips, 0)])
    if (e.ok) assert.equal(e.strips.find((s) => s.k === 'rail').w, 24)
  assert.deepEqual(presets(l, strips), [])
  const m = measure(makeFrame(l), strips, [])
  assert.equal(m.parts.length, 1)
  assert.ok(m.longest > 40)
})

test('straight-and-turn arrows survive a shared link', async () => {
  const { packStrips, unpackStrips } = await import('../../../lib/store.ts')
  const strips = ['left', 'right', 'both'].map((also) => ({ k: 'drive', w: 10.5, d: 'in', also }))
  assert.deepEqual(unpackStrips(packStrips(strips)), strips)
  assert.deepEqual(unpackStrips('di10,ti9<'), [{ k: 'drive', w: 10, d: 'in' }, { k: 'turn', w: 9, d: 'in', to: 'left' }])
})

test('a design saved before a rebuild finds its streets again', async () => {
  const at = (deg, r = 45) => [Math.sin((deg * Math.PI) / 180) * r, -Math.cos((deg * Math.PI) / 180) * r]
  const place = (...degs) => ({
    legs: degs.map((d, id) => ({ id, at: at(d) })),
    corners: degs.map((_, i) => ({ ok: true, legA: i, legB: (i + 1) % degs.length })),
  })
  const before = place(180, 270, 0)
  const bump = (corner) => ({ kind: 'bump', corner, dA: 20, dB: 20, lA: 24, lB: 24, r: 10, id: 'i0', finish: 'paint', color: 0, built: false })
  const saved = { items: [bump(1)], plan: { 1: { xw: 'ladder' }, 2: { xw: 'none' } } }
  const link = await decode(await encode(saved, before))
  // unchanged, and nudged a few degrees
  assert.deepEqual(tidy(link, before), saved)
  assert.deepEqual(tidy(link, place(184, 266, 3)), saved)
  // a street to the southwest was added: west is now 2 and north is 3
  const after = tidy(link, place(180, 225, 270, 0))
  assert.deepEqual(after, { items: [bump(2)], plan: { 2: { xw: 'ladder' }, 3: { xw: 'none' } } })
  // the corner is gone when a new street splits it, and so is a street that no longer exists
  assert.deepEqual(tidy(link, place(180, 270, 315, 0)).items, [])
  assert.deepEqual(tidy(link, place(90, 180, 270)), { items: [], plan: { 2: { xw: 'ladder' } } })
})
