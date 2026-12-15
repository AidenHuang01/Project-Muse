import test from 'node:test'
import assert from 'node:assert/strict'
import { importer, Settings } from '@coderline/alphatab'
import { gp, load, roundtrip } from '../scripts/score'
import { plan, planTracks, settings, selectTracks } from '../scripts/optimizer'
import { auditPatterns, gripKey } from '../scripts/patterns'
import { validate } from '../scripts/validate'
import { grip, assign } from '../scripts/hand'
function score(music: string, tempo = 120) {
  const i = new importer.AlphaTexImporter()
  i.initFromString('\\title "Electric" \\tempo ' + tempo + ' . ' + music, new Settings())
  return load(gp(i.readScore()))
}
const riff = ':8 0.3 2.3 0.2 3.2 0.1 8.2 10.2 12.2 | :2 -.2 15.2'
const range = { track: 0, from: 1, to: 1 }
test('search with context, same-pitch changes, index position and exact GP validation', () => {
  const a = score(riff),
    b = score(riff)
  const r = plan(b, range, {}, true)
  assert.deepEqual(r, plan(a, range))
  assert.deepEqual(
    r.guide.map((x) => x.after.fret),
    [10, 12, 9, 12, 9, 12, 10, 12],
  )
  assert.deepEqual(
    r.guide.slice(0, 7).map((x) => x.after.finger),
    [2, 4, 1, 4, 1, 4, 2],
  )
  assert(r.guide.every((x) => x.after.position === 9))
  assert(r.guide.filter((x) => x.moved).every((x) => x.reason))
  assert(r.after.difficultyScore < r.before.difficultyScore)
  const result = roundtrip(b)
  assert(result.report.valid)
  assert(validate(a, result.score, r).valid)
  r.guide[0].bar = 2
  assert(!validate(a, result.score, r).valid)
})
test('chords, octave geometry, playable barres, interruptions and open strings', () => {
  const phrase = ':2 (5.5 7.3) (5.5 7.4 7.3)'
  const a = score(phrase),
    b = score(phrase)
  const r = plan(b, range, { target: 10, min: 9, keep: false, role: 'rhythm' }, true)
  assert(r.changed >= 2)
  assert.equal(
    r.guide[1].after.string - r.guide[0].after.string,
    r.guide[1].before.string - r.guide[0].before.string,
  )
  assert(validate(a, load(gp(b)), r).valid)
  const notes = [3, 0, 3, 5, 3].map((fret, i) => ({ fret, string: i + 1 }))
  const { groups } = grip(notes)
  const f = assign(notes, groups, 3)
  assert.notEqual(f[0], f[2])
  assert.equal(f[1], null)
  assert.equal(f[2], f[4])
  assert.notEqual(f[3], f[4])
})
test('protect both ends of legato, slide and tie, bend, harmonic, palm mute and let ring', () => {
  const tex = ':8 5.2{h} 7.2 7.2{h} 5.2 5.3{sl} 7.3 5.3{b (0 4)} 5.3{nh} | :4 5.3{pm} 4.3{lr} 3.3 -.3'
  const a = score(tex),
    b = score(tex)
  const r = plan(b, { ...range, to: 2 }, { min: 10, max: 16 }, true)
  assert.equal(r.skipped.length, 12)
  assert.equal(r.changed, 0)
  assert(validate(a, load(gp(b)), r).valid)
  b.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0].isPalmMute = false
  assert(!validate(a, b).status.technique)
})
test('validated phrase directions, protected solo and preset boundaries', () => {
  const a = score(riff)
  const p = { ...range, lock: true, label: '保留主奏主题' }
  const r = plan(a, range, { phrases: [p] })
  assert.equal(r.changed, 0)
  assert(r.guide.every((x) => x.phrase === p.label))
  assert.throws(() => plan(a, range, { phrases: [p, p] }))
  assert.throws(() => settings({ speed: -1 }))
  assert.throws(() => settings({ style: 'metal' }))
  for (const difficulty of ['beginner', 'intermediate', 'advanced']) {
    const b = score(riff)
    const r = plan(b, range, { difficulty }, true)
    assert(validate(a, load(gp(b)), r).valid)
  }
})
test('speed changes transition cost, tempo tampering fails validation', () => {
  const a = score(riff, 90),
    b = score(riff, 200)
  const cost = (s: ReturnType<typeof score>, speed: number) => plan(s, range, { speed }).before.cost
  assert.equal(cost(a, 0), cost(a, 2))
  assert(cost(b, 2) > cost(b, 0))
  assert(!validate(a, b).valid)
})
test('automatic guitar selection, explicit subset and multi-track GP7 export', () => {
  const tex = String.raw`\track "Lead Guitar" :4 0.1 10.2 1.1 10.2 | \track "Rhythm Guitar" :4 0.1 10.2 1.1 10.2 | \track "Vocals" :4 0.1 10.2 1.1 10.2`
  const a = score(tex),
    b = score(tex)
  assert.deepEqual(selectTracks(a, 'all'), [0, 1])
  assert.deepEqual(selectTracks(a, '1,0'), [1, 0])
  assert.throws(() => selectTracks(a, '0,0'))
  const r = planTracks(b, range, {}, true, 'all')
  assert('tracks' in r && r.tracks.every((t) => t.changed > 0))
  const compared = validate(a, load(gp(b)), r)
  assert(compared.valid, compared.errors.join())
  assert(compared.changes.every((x) => x.track !== 2))
})
test('phrase profile applies only to selected bars and honors existing fingers', () => {
  const a = score(':4 0.1 10.2 1.1 10.2 | 2.2 10.2 1.1 10.2')
  const n = a.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0]
  n.leftHandFinger = 3
  const r = plan(
    a,
    { ...range, to: 2 },
    { phrases: [{ ...range, label: '伴奏', role: 'rhythm', target: 7, style: 'j-pop' }] },
    true,
  )
  assert(r.guide.filter((x) => x.bar === 1).every((x) => x.role === 'rhythm' && x.phrase === '伴奏'))
  const locked = r.guide.find((x) => x.bar === 2 && x.beat === 0)!
  assert.equal(locked.role, 'lead')
  assert.equal(locked.after.finger, 3)
  assert(!locked.moved)
})
test('a unison cannot silently swap palm mute between strings', () => {
  const a = score(':4 (0.1 5.2)'),
    b = score(':4 (0.1 5.2)')
  a.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].isPalmMute = true
  b.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[1].isPalmMute = true
  assert(!validate(a, b).status.technique)
})
const bb = '(1.1 3.2 3.3 3.4 1.5)'
const high = '(6.2 7.3 8.4 8.5 6.6)'
const repeat = (notes: string, count: number) => Array(count).fill(notes).join(' ')
const row = (s: ReturnType<typeof score>, i: number) => s.tracks[0].staves[0].bars[i].voices[0].beats
const grips = (s: ReturnType<typeof score>, i: number) => row(s, i).map((b) => gripKey(b.notes))

test('strums keep one grip through bar lines or stay intact when protected or cut by selection', () => {
  const tex = ':4 ' + repeat(bb, 4) + ' | ' + repeat(bb, 4)
  const whole = { ...range, to: 2 },
    options = { min: 5, max: 9, role: 'rhythm' }
  const a = score(tex),
    b = score(tex)
  const r = plan(b, whole, options, true)
  assert(r.changed === 40)
  assert.equal(new Set([...grips(b, 0), ...grips(b, 1)]).size, 1)
  assert(validate(a, load(gp(b)), r).valid)
  assert.equal(plan(score(tex), range, options, true).changed, 0)
  const locked = score(tex)
  row(locked, 1)[3].notes[0].isPalmMute = true
  assert.equal(plan(locked, whole, options, true).changed, 0)
})
test('split strum passes the pitch check but fails consistency and is repaired as a unit', () => {
  const a = score(':8 ' + repeat(bb, 8))
  const b = score(':8 ' + repeat(high, 2) + ' ' + repeat(bb, 6))
  assert(validate(a, b).valid)
  assert(auditPatterns(a, b, range).some((msg) => msg.includes('扫弦')))
  const r = plan(b, range, {}, true)
  assert.equal(r.changed, 10)
  assert.deepEqual(grips(b, 0), grips(a, 0))
  assert.deepEqual(auditPatterns(a, b, range), [])
})
test('joint riff search uses the same grip and fingers with or without a tied ending', () => {
  const lead = ':8 8.5 10.5 12.5 10.4 12.4 10.3 12.3 14.3'
  const tex = lead + ' | :1 -.3 | ' + lead + ' | :2 10.2 10.2'
  const a = score(tex),
    b = score(tex),
    whole = { ...range, to: 4 }
  const r = plan(b, whole, {}, true)
  assert(r.changed > 0)
  assert.deepEqual(grips(b, 0), grips(b, 2))
  assert.deepEqual(
    r.guide.filter((x) => x.bar === 1).map((x) => x.after),
    r.guide.filter((x) => x.bar === 3).map((x) => x.after),
  )
  assert.equal(row(b, 0)[7].notes[0].fret, 14)
  assert(validate(a, load(gp(b)), r).valid)
  assert(r.patterns.some((p) => p.kind === 'riff' && p.length === 8 && p.starts.length === 2))
  const n = row(b, 2)[0].notes[0]
  n.string = n.string === 1 ? 2 : 1
  n.fret = n.string === 1 ? 13 : 8
  assert(auditPatterns(a, b, whole).some((msg) => msg.includes('riff')))
})
test('same riff at different original frets, in-bar repeats and incompatible locks', () => {
  const low = '8.5 10.5 7.4 10.4',
    up = '13.6 15.6 12.5 15.5'
  const s = score(':8 ' + low + ' ' + up)
  const r = plan(s, range, {}, true)
  assert(r.changed > 0)
  assert.deepEqual(grips(s, 0).slice(0, 4), grips(s, 0).slice(4))
  const locked = score(':8 ' + low + ' ' + up)
  row(locked, 0)[0].notes[0].leftHandFinger = 1
  row(locked, 0)[4].notes[0].leftHandFinger = 2
  const conflict = plan(locked, range, {}, true)
  assert(conflict.patterns.some((p) => p.status === 'conflict'))
  assert.equal(row(locked, 0)[0].notes[0].fret, 8)
  assert.equal(row(locked, 0)[4].notes[0].fret, 13)
  const other = score(':8 ' + low + ' | :4 ' + up)
  assert(!plan(other, { ...range, to: 2 }).patterns.some((p) => p.kind === 'riff'))
})
