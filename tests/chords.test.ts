import assert from 'node:assert/strict'
import test from 'node:test'
import { model } from '@coderline/alphatab'
import { annotateChords } from '../src/chords'
import { fixture } from './fixture'
import { json } from '../src/score'

const c = '(0.1 1.2 0.3 2.4 3.5)'
const bb1 = '(1.1 3.2 2.3 0.4 1.5)'
const bb2 = '(1.1 3.2 2.3 3.4 1.5)'
const f = '(1.1 1.2 2.3 3.4 3.5 1.6)'
const example = (music: string) => fixture(String.raw`\title "Changes" . ${music}`)
function labels(s: ReturnType<typeof example>) {
  return s.tracks[0].staves[0].bars.flatMap((b) =>
    b.voices[0].beats
      .filter((x) => x.chord)
      .map((x) => [b.index + 1, x.index, x.chord!.name, x.chord!.strings]),
  )
}
test('repeat strums across bars, chord revoicing, tied continuation and restoration', () => {
  const score = example(
    `:4 ${bb1} ${bb1} ${bb1} ${bb1} | ${bb1} ${bb2} ${bb2} ${f} | (-.1 -.2 -.3 -.4 -.5 -.6) ${f} ${f} ${f}`,
  )
  const before = json(score)
  const reset = annotateChords(score)
  assert.deepEqual(labels(score), [
    [1, 0, 'B♭maj7', [1, 3, 2, 0, 1, -1]],
    [2, 1, 'B♭maj7', [1, 3, 2, 3, 1, -1]],
    [2, 3, 'F', [1, 1, 2, 3, 3, 1]],
  ])
  reset()
  assert.equal(json(score), before)
})
test('capo, inversion, power chord, high position, melody and percussion', () => {
  const s = example(
    `:4 ${c} (0.1 1.2 0.3 2.4) (5.6 7.5) 0.1 | (8.6 10.5 10.4 9.3 8.2 8.1) (5.6 7.4) 0.1 2.1`,
  )
  const staff = s.tracks[0].staves[0]
  staff.capo = 2
  const reset = annotateChords(s)
  assert.deepEqual(
    labels(s).map((x) => x[2]),
    ['D', 'D/F♯', 'B5', 'D'],
  )
  assert.equal(staff.bars[1].voices[0].beats[0].chord?.firstFret, 8)
  reset()
  staff.isPercussion = true
  annotateChords(s)
  assert.deepEqual(labels(s), [])
})
test('a written symbol takes priority and can obtain a grip from tab without changing GP data', () => {
  const s = example(`:4 ${c} ${c} ${c} ${f}`)
  const staff = s.tracks[0].staves[0]
  const custom = new model.Chord()
  custom.name = 'C (verse)'
  staff.addChord('written', custom)
  const beats = staff.bars[0].voices[0].beats
  beats[0].chordId = beats[1].chordId = 'written'
  const reset = annotateChords(s)
  assert.deepEqual(
    labels(s).map((x) => x[2]),
    ['C (verse)', 'F'],
  )
  assert.deepEqual(beats[0].chord?.strings, [0, 1, 0, 2, 3, -1])
  reset()
  assert.equal(beats[0].chord, custom)
  assert.equal(beats[1].chord, custom)
  assert.equal(staff.chords?.size, 1)
})
test('diagrams follow a change of string and fret on the browser copy', () => {
  const s = example(`:1 ${c}`)
  const beat = s.tracks[0].staves[0].bars[0].voices[0].beats[0]
  const reset = annotateChords(s)
  assert.deepEqual(beat.chord?.strings, [0, 1, 0, 2, 3, -1])
  reset()
  const frets = [3, 5, 5, 5, 3]
  for (const n of beat.notes) n.fret = frets[6 - n.string]
  annotateChords(s)
  assert.deepEqual(beat.chord?.strings, [3, 5, 5, 5, 3, -1])
  assert.equal(beat.chord?.name, 'C')
})
