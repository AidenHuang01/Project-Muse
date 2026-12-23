import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectNotes, suggestTab, draftGp } from '../src/transcribe'
import { takeSettings, wavHeader } from '../src/capture'
import { load } from '../src/score'

function samples(rate: number, segments: [number, number, number?][]) {
  const out = new Int16Array(Math.round((segments.reduce((sum, s) => sum + s[1], 0) * rate) / 1000))
  let start = 0
  for (const [midi, ms, level = 0.4] of segments) {
    const hz = 440 * 2 ** ((midi - 69) / 12)
    const length = Math.round((ms * rate) / 1000)
    for (let i = 0; i < length && midi; i++) {
      const phase = (2 * Math.PI * i * hz) / rate
      out[start + i] = Math.round(level * 32767 * (Math.sin(phase) + 0.25 * Math.sin(phase * 2)))
    }
    start += length
  }
  return out
}

test('measures pitch, tuning error and actual timing separately from the draft grid', async () => {
  for (const rate of [44100, 48000, 96000]) {
    const pcm = samples(rate, [
      [0, 210],
      [40, 280],
      [0, 115],
      [45.2, 310],
      [0, 70],
      [45, 250],
      [0, 250],
    ])
    const notes = await detectNotes(pcm, rate)
    assert.deepEqual(
      notes.map((n) => n.midi),
      [40, 45, 45],
    )
    assert.equal(notes[0].name, 'E2')
    assert.ok(Math.abs(notes[1].cents - 20) < 4)
    assert.ok(Math.abs(notes[1].startMs - 605) <= 25)
    assert.ok(Math.abs(notes[1].durationMs - 310) <= 40)
    assert.ok(notes.every((n) => n.clarity >= 0.85))
  }
})
test('one missing audio block does not split a sustained note', async () => {
  const pcm = samples(48000, [[45, 650]])
  pcm.fill(0, 250 * 48, 260 * 48)
  const notes = await detectNotes(pcm, 48000)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].midi, 45)
  assert.ok(notes[0].durationMs > 600)
})
test('short legato runs and reattacks on the same pitch', async () => {
  const notes = await detectNotes(
    samples(48000, [
      [61, 90],
      [64, 90],
      [62, 90],
      [61, 90],
      [0, 80],
      [59, 220, 0.04],
      [59, 220],
    ]),
    48000,
  )
  assert.deepEqual(
    notes.map((n) => n.midi),
    [61, 64, 62, 61, 59, 59],
  )
})
test('GP round trip keeps the attack pitches for alternate tuning, rests and ties across bars', async () => {
  const tuning = [63, 58, 54, 49, 44, 39]
  const notes = await detectNotes(
    samples(48000, [
      [0, 310],
      [39, 2300],
      [0, 500],
      [55, 250],
      [57, 300],
    ]),
    48000,
  )
  suggestTab(notes, tuning)
  assert.deepEqual(notes[0].estimatedTab, { string: 6, fret: 0 })
  const before = structuredClone(notes)
  const draft = draftGp(notes, tuning, 120, 'test')!
  assert.equal(draft.offsetMs, notes[0].startMs)
  assert.equal(draft.count, 3)
  assert.deepEqual(notes, before)
  const score = load(draft.bytes)
  const staff = score.tracks[0].staves[0]
  assert.equal(score.tempo, 120)
  assert.deepEqual(staff.tuning, tuning)
  assert.equal(staff.bars.length, 2)
  const beats = staff.bars.flatMap((b) => b.voices[0].beats)
  assert.ok(beats.some((b) => b.isRest))
  assert.ok(beats.some((b) => b.notes.some((n) => n.isTieDestination)))
  assert.deepEqual(
    beats.flatMap((b) => b.notes.filter((n) => !n.isTieDestination).map((n) => n.realValue)),
    [39, 55, 57],
  )
})
test('silence and out of range notes do not generate fake tab', async () => {
  const { tuning } = takeSettings(120)
  const silent = await detectNotes(new Int16Array(48000), 48000)
  assert.deepEqual(silent, [])
  assert.equal(draftGp(silent, tuning, 120, 'test'), null)
  const notes = await detectNotes(samples(48000, [[38, 500]]), 48000)
  assert.equal(notes[0].midi, 38)
  suggestTab(notes, tuning)
  assert.equal(draftGp(notes, tuning, 120, 'test'), null)
})
test('WAV has a canonical mono PCM16 header', () => {
  const header = Buffer.from(wavHeader(48000, 96000))
  assert.equal(header.length, 44)
  assert.equal(header.readUInt32LE(4), 192036)
  assert.equal(header.readUInt16LE(22), 1)
  assert.equal(header.readUInt32LE(24), 48000)
  assert.equal(header.readUInt16LE(34), 16)
  assert.equal(header.readUInt32LE(40), 192000)
})
