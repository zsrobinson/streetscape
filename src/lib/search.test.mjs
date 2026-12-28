// node --test src/lib/search.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildEngine, feet, oneOff, search } from './search.ts'

const raw = JSON.parse(readFileSync(new URL('../../public/data/index.json', import.meta.url), 'utf8'))
const rows = raw.sites.map(([slug, name, h, lon, lat, legs, c, traffic]) => ({
  slug, name, hood: h < 0 ? null : raw.hoods[h], lon, lat, legs, control: c === 2 ? 'signal' : c === 1 ? 'stop' : null, traffic,
}))
const engine = buildEngine(rows)
const has = (name, ...parts) => parts.every((p) => name.includes(p))

/** What somebody types, and the streets the first answer must be on. */
const corners = [
  ['charles and north', 'Charles St', 'North Ave'],
  ['north & charles', 'Charles St', 'North Ave'],
  ['north and charles', 'Charles St', 'North Ave'],
  ['charles north', 'Charles St', 'North Ave'],
  ['n charles st / e north ave', 'Charles St', 'North Ave'],
  ['CHARLES ST @ NORTH AVE', 'Charles St', 'North Ave'],
  ['greenmount 33rd', 'Greenmount Ave', '33rd St'],
  ['greenmount 33', 'Greenmount Ave', '33rd St'],
  ['33rd and greenmount', 'Greenmount Ave', '33rd St'],
  ['thirty third and greenmount', 'Greenmount Ave', '33rd St'],
  ['greenmonut 33rd', 'Greenmount Ave', '33rd St'],
  ['green mount & 33rd', 'Greenmount Ave', '33rd St'],
  ['mlk and pratt', 'Martin Luther King Jr Blvd', 'Pratt St'],
  ['martin luther king pratt', 'Martin Luther King Jr Blvd', 'Pratt St'],
  ['dr martin luther king jr blvd and w pratt st', 'Martin Luther King Jr Blvd', 'Pratt St'],
  ['st paul 25th', 'Saint Paul St', '25th St'],
  ['saint paul street and 25th street', 'Saint Paul St', '25th St'],
  ['25th st paul', 'Saint Paul St', '25th St'],
  ['belair white ave', 'Belair Rd', 'White Ave'],
  ['bel air rd and white', 'Belair Rd', 'White Ave'],
  ['mt royal and charles', 'Mount Royal Ave', 'Charles St'],
  ['eastren and broadway', 'Eastern Ave', 'Broadway'],
  ['odonnell and conkling', "O'donnell St", 'Conkling St'],
  ['coldspring and york', 'Cold Spring Ln', 'York Rd'],
  ['york rd northern parkway', 'York Rd', 'Northern Pkwy'],
  ['park heights belvedere', 'Park Heights Ave', 'Belvedere Ave'],
  ['falls 36th', 'Falls Rd', '36th St'],
  ['corner of light st and pratt st', 'Light St', 'Pratt St'],
  ['alameda and 33rd', 'The Alameda', '33rd St'],
  ['key highway light', 'Key Hwy', 'Light St'],
]
for (const [q, ...streets] of corners)
  test(`"${q}"`, () => {
    const r = search(engine, q)
    assert.ok(r.hits.length, 'found nothing')
    assert.ok(has(r.hits[0].row.name, ...streets), `first answer was ${r.hits[0].row.name}`)
  })

for (const [q, street] of [['harford rd', 'Harford Rd'], ['harfrod road', 'Harford Rd'], ['33', '33rd St'], ['33rd', '33rd St'], ['charles and', 'Charles St'], ["o'donnell", "O'donnell St"], ['st paul', 'Saint Paul St']])
  test(`one street: "${q}"`, () => {
    const { hits } = search(engine, q, 500)
    assert.ok(hits.length > 10)
    for (const h of hits) assert.ok(h.row.name.includes(street.replace(/ (St|Rd)$/, '')), h.row.name)
  })

for (const [q, hood] of [['Fells Point', 'Fells Point'], ['hampden', 'Hampden'], ['mt vernon', 'Mount Vernon'], ['canton', 'Canton']])
  test(`a neighbourhood: "${q}"`, () => {
    const r = search(engine, q)
    assert.deepEqual(r.about, { kind: 'hood', label: hood })
    assert.ok(r.hits.every((h) => h.row.hood === hood))
  })

test('a street within a neighbourhood', () => {
  const { hits } = search(engine, 'broadway fells point')
  assert.ok(hits.length > 2)
  for (const h of hits) assert.ok(h.row.name.includes('Broadway') && h.row.hood === 'Fells Point')
})

test('busier crossings come first on one street', () => {
  const { hits, total, about } = search(engine, 'harford rd')
  assert.deepEqual(about, { kind: 'street', label: 'Harford Rd' })
  assert.ok(total > 40)
  assert.ok(hits[0].row.traffic >= hits[20].row.traffic)
})

test('a direction prefers its own side but does not hide the other', () => {
  const west = search(engine, 'w north ave', 500)
  assert.ok(west.hits.every((h) => h.row.name.includes('W North Ave')))
  assert.ok(west.others.some((h) => h.row.name.includes('E North Ave')))
})

test('every prefix of a good query keeps finding something', () => {
  const q = 'n charles st & w 25th st'
  for (let n = 1; n <= q.length; n++) assert.ok(search(engine, q.slice(0, n)).hits.length, q.slice(0, n))
})

test('streets that never meet are named, not guessed at', () => {
  const r = search(engine, 'charles and harford')
  assert.equal(r.hits.length, 0)
  assert.deepEqual(r.apart, ['Charles St', 'Harford Rd'])
})

test('nonsense and empty input find nothing', () => {
  for (const q of ['xyzzy', '', '   ', '&', '?!', '((', '9999'])
    assert.equal(search(engine, q).hits.length, 0, q)
})

test('two halves of one divided crossing are one answer', () => {
  const names = search(engine, 'light and pratt').hits.map((h) => h.row.name)
  assert.equal(names.length, 1)
})

test('matched letters are marked', () => {
  const { row, name } = search(engine, 'char and north ave').hits.find((h) => h.row.name.includes('Charles St'))
  assert.ok(name.map(([a, b]) => row.name.slice(a, b)).includes('Char'))
})

test('it is fast enough to run on every key', () => {
  for (let i = 0; i < 20; i++) search(engine, 'martin luther king and pratt')
  const t = performance.now()
  for (let i = 0; i < 20; i++) search(engine, 'martin luther king and pratt')
  assert.ok((performance.now() - t) / 20 < 40)
})

test('helpers', () => {
  assert.ok(oneOff('harfrod', 'harford') && oneOff('greenmont', 'greenmount') && oneOff('pratt', 'prat'))
  assert.ok(!oneOff('pratt', 'light'))
  assert.ok(Math.abs(feet({ lon: -76.6, lat: 39.3 }, { lon: -76.6, lat: 39.31 }) - 3646) < 5)
})
