import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { load, compare, edit, excerpt, gp, roundtrip, parse, json } from '../src/score'
import { plan } from '../src/optimizer'
import { fixture } from './fixture'
const r = { track: 0, from: 1, to: 3 }
const addr = { track: 0, staff: 0, bar: 1, voice: 0, beat: 0, note: 0 }
test('ascending eighths stay in one position across open strings and resolve to a fixed tie', () => {
  const a = fixture(String.raw`\title "Position" . :8 0.3 2.3 0.2 3.2 0.1 8.2 10.2 12.2 | :2 -.2 15.2`)
  const b = load(gp(a))
  const report = plan(b, { track: 0, from: 1, to: 1 }, {}, true)
  assert.equal(report.before.maxSpan, 10)
  assert.equal(report.before.maxChordSpan, 0)
  assert.equal(report.after.shift, 0)
  assert(report.after.maxSpan <= 3)
  const result = load(gp(b))
  const bars = result.tracks[0].staves[0].bars
  const run = bars[0].voices[0].beats.map((x) => x.notes[0])
  assert(run.every((n) => n.fret >= 9 && n.fret <= 12))
  assert.deepEqual(
    run.map((n) => n.string),
    [2, 2, 3, 3, 4, 4, 5, 5],
  )
  assert(bars[1].voices[0].beats[0].notes[0].isTieDestination)
  const diff = compare(a, result)
  assert(diff.valid, diff.errors.join())
  assert(diff.changes.every((c) => c.bar === 1))
})
test('the hand position survives open strings and bar lines, but resets after a rest', () => {
  const run = (middle: string) => {
    const s = fixture(String.raw`\title "Reach" . :4 r r 2.3 0.1 | ${middle} 12.2`)
    return plan(s, { track: 0, from: 1, to: 2 }).before
  }
  assert.equal(run(':4').maxSpan, 10)
  assert.equal(run(':4').shift, 7)
  assert.equal(run(':4 r').maxSpan, 0)
  assert.equal(run(':4 r').shift, 0)
})
test('GP7, chord sets, pitch, absolute ticks, durations, linked techniques and actual MIDI', () => {
  const a = fixture(),
    b = fixture()
  const report = plan(b, r, {}, true)
  assert(report.changed > 0)
  assert(report.after.cost < report.before.cost)
  assert(report.skipped.some((x) => x.reason.includes('击勾')))
  const c = roundtrip(b)
  assert(c.report.valid, c.report.errors.join())
  const diff = compare(a, c.score)
  assert(diff.valid, diff.errors.join())
  assert.equal(diff.changes.length, report.changed)
  assert(!diff.changes.some((x) => x.bar === 3 && x.beat < 2))
  assert.deepEqual(plan(fixture(), r, {}), report)
  for (const bar of excerpt(c.score, r).staves[0].bars)
    for (const beat of bar.voices[0].beats)
      assert.equal(new Set(beat.notes.map((n) => n.string)).size, beat.notes.length)
})
test('alternate tuning, capo, range and unsatisfiable constraint', () => {
  const a = fixture(),
    st = a.tracks[0].staves[0]
  st.tuning[0] = 62
  st.tuning[5] = 38
  st.capo = 2
  const b = parse(json(a))
  plan(b, { ...r, to: 1 }, { keep: false, target: 5 }, true)
  const d = compare(a, load(gp(b)))
  assert(d.valid, d.errors.join())
  assert(d.changes.length && d.changes.every((x) => x.bar === 1))
  assert(plan(a, r, { min: 32, max: 33 }).skipped.length > 0)
  assert.throws(() => plan(a, r, { min: 8, max: 4 }))
})
test('reject changed onset, pitches, note lengths, technique, chord, tuning', () => {
  const a = fixture()
  for (const b of [
    edit(fixture(), { ...addr, op: 'duration', duration: 8 }),
    edit(fixture(), { ...addr, op: 'move', string: 6, fret: 5 }),
    edit(fixture(), { ...addr, op: 'delete', bar: 2 }),
    edit(fixture(), { ...addr, op: 'add', string: 3, fret: 4 }),
  ]) {
    const d = compare(a, b)
    assert(!d.valid)
    assert(!d.status.midi)
  }
  const b = fixture()
  b.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].isPalmMute = true
  assert(!compare(a, b).status.technique)
  const c = fixture()
  c.tracks[0].staves[0].tuning[0]--
  assert(!compare(a, c).status.structure)
})
test('multivoice overlap locks both beats', () => {
  const a = fixture(String.raw`\track "Lead" \staff{tabs} \voice :2 0.1 10.2 | \voice :4 3.6 3.6 3.6 3.6`)
  const p = plan(a, { ...r, to: 1 }, {}, true)
  assert.equal(p.changed, 0)
  assert(p.skipped.some((x) => x.reason.includes('重叠')))
})
const sample = process.env.GP_FILE || '.local/song.gp'
test('local GP round trip and optimization', { skip: !existsSync(sample) }, () => {
  const data = readFileSync(sample),
    a = load(data),
    b = load(data)
  const initial = roundtrip(a)
  assert(initial.report.valid, initial.report.errors.join())
  assert.equal(initial.report.changes.length, 0)
  const report = plan(b, { ...r, to: b.masterBars.length }, {}, true)
  const actual = compare(a, load(gp(b)))
  assert(actual.valid, actual.errors.join())
  assert.equal(report.changed, actual.changes.length)
  console.log({
    bars: b.masterBars.length,
    tracks: b.tracks.length,
    changed: report.changed,
    status: actual.status,
    warnings: initial.report.warnings,
  })
})
