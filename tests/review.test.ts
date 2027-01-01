import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { gp } from '../src/score'
import { noteAt } from '../src/address'
import { fixture } from './fixture'
import { review, type NoteFile } from '../src/review'
import { scoreTimeline, clockRuns } from '../src/review/timeline'
import { refineAttacks } from '../src/review/evaluate'
import { pitchName } from '../src/technique'
import { type PlayedNote, type Frame, pitchFrames, detectNotes } from '../src/transcribe'

function tone(midi: number, startMs: number, durationMs = 110, cents = 0): PlayedNote {
  return {
    name: pitchName(midi),
    midi,
    startMs,
    durationMs,
    cents,
    clarity: 0.99,
    hz: 440 * 2 ** ((midi - 69 + cents / 100) / 12),
  }
}
function take(notes: PlayedNote[], durationMs = 12000): NoteFile {
  return {
    format: 'muse-monophonic-v1',
    id: 'test',
    title: 'test',
    recordedAt: '2026-12-31T12:00:00Z',
    sampleRate: 48000,
    durationMs,
    bpm: 40,
    tuning: [64, 59, 55, 50, 45, 40],
    notes,
  }
}
const pitches = [45, 47, 48, 50, 52, 50, 48, 47]
const scale = () => fixture(String.raw`\title "Scale" \tempo 175 . :8 0.5 2.5 3.5 5.5 7.5 5.5 3.5 2.5`)
const perform = (offset = 400, spacing = 250) => pitches.map((p, i) => tone(p, offset + spacing * i))
const clock = (base: number) =>
  Array.from({ length: 9 }, (_, i) => ({ ms: base + 250 * i, tick: i * 480, playing: true }))
const reference = {
  title: 'Scale',
  track: 0,
  trackName: 'Lead',
  speed: 0.5,
  startTick: 0,
  positions: clock(400),
}

test('free performance locates a phrase ignoring the import title, grid BPM, score BPM and leading silence', () => {
  const score = fixture(
    String.raw`\title "Longer" \tempo 180 . :4 1.1 3.1 2.1 5.1 | :8 0.5 2.5 3.5 5.5 7.5 5.5 3.5 2.5 | :2 7.1 0.1`,
  )
  const data = { ...take(perform(2300, 300)), reference }
  const report = review(data, score).comparison!
  assert.equal(report.mode, 'free')
  assert.equal(report.from, 2)
  assert.equal(report.to, 2)
  assert.equal(report.bpm, 100)
  assert.equal(report.hitRate, 100)
  assert.equal(report.bars[0].bpm, 100)
  assert.equal(report.medianAbsMs, 0)
  assert.deepEqual(
    report.events.map((e) => e.midi),
    pitches,
  )
  assert.deepEqual(
    report.events.map((e) => noteAt(score, e.position).realValue),
    pitches,
  )
  assert.deepEqual(report, review({ ...data, bpm: 300 }, score).comparison)
})
test('no reference reports density but requires an explicit subdivision to estimate BPM', () => {
  const data = take(perform(300, 150))
  const stats = review(data).activity
  assert.equal(stats.conditionalBpm, undefined)
  assert.equal(stats.notesPerSecond, 6.7)
  assert.equal(review(data, undefined, { subdivision: 4 }).activity.conditionalBpm, 100)
  assert.equal(review(data, undefined, { subdivision: 3 }).activity.conditionalBpm, 133.3)
  assert.equal(review(data, undefined, { startMs: 450, endMs: 900 }).activity.attacks, 3)
  assert.equal(review(take([])).activity.notesPerSecond, undefined)
})
test('free alignment handles a dropped note, extra attack and a pitch substitution without shifting the remainder', () => {
  const notes = perform()
  notes.splice(2, 1)
  notes[3] = tone(53, 1400)
  notes.splice(5, 0, tone(59, 1780, 50))
  const c = review(take(notes), scale(), { from: 1 }).comparison!
  assert.equal(c.targets, 8)
  assert.equal(c.hits, 6)
  assert.equal(c.missed, 1)
  assert.equal(c.wrong, 1)
  assert.equal(c.events[2].status, 'missed')
  assert.equal(c.events[4].heard, 'F3')
  assert.deepEqual(
    c.extra.map((n) => n.ms),
    [1780],
  )
  assert.equal(c.bpm, 120)
  assert.equal(c.hitRate, 75)
})
test('explicit bar selection counts missing edge attacks and rejects accidental one-note matches', () => {
  const c = review(take(perform().slice(1, -1)), scale(), { from: 1, to: 1 }).comparison!
  assert.equal(c.missed, 2)
  assert.equal(c.events[0].status, 'missed')
  assert.equal(c.events.at(-1)!.status, 'missed')
  const mismatch = review(take([tone(45, 0), tone(80, 500), tone(82, 1000)]), scale()).comparison!
  assert.equal(mismatch.reliable, false)
  assert.equal(mismatch.hitRate, undefined)
  assert.equal(mismatch.bpm, undefined)
})
test('fixed playback clock honors latency, loop resets, pitch errors, and deviations around a steady pulse', () => {
  const notes = [...perform(475), ...perform(2475)]
  notes[2] = tone(48, 1060, 110, -36)
  notes[12].startMs -= 72
  notes.splice(6, 1)
  const data = {
    ...take(notes, 4600),
    reference: { ...reference, positions: [...clock(400).slice(0, 8), ...clock(2400)] },
  }
  const c = review(data, scale(), { latencyMs: 75 }).comparison!
  assert.equal(c.mode, 'playback')
  assert.equal(c.passes, 2)
  assert.equal(c.targets, 16)
  assert.equal(c.events[2].offsetMs, 85)
  assert.equal(c.events[2].reason, '偏低')
  assert.equal(c.events[12].offsetMs, -72)
  assert.equal(c.medianAbsMs, 0)
  assert.equal(c.onTime, 13)
  assert.equal(c.missed, 1)
  assert.equal(c.hitRate, 87.5)
  assert.equal(c.bpm, 120)
  assert.deepEqual(
    c.bars.map((b) => b.pass),
    [1, 2],
  )
})
test('a pause or a forward seek never scores the skipped section', () => {
  const positions = [
    ...clock(400).slice(0, 3),
    { ms: 1000, tick: 1152, playing: false },
    ...clock(1400).slice(5),
  ]
  assert.equal(clockRuns(positions, 4400).length, 2)
  const c = review({ ...take([], 4400), reference: { ...reference, positions } }, scale()).comparison!
  assert.deepEqual(
    c.events.map((e) => e.tick),
    [0, 480, 960, 2400, 2880, 3360],
  )
  assert.equal(c.hits, 0)
  assert.equal(c.bpm, undefined)
  assert.equal(c.missed, 6)
})
test('ignores chords, dead notes and ties, expands GP repeats and does not mutate source notes', () => {
  const score = fixture(String.raw`\title "Voices" . \ro :4 0.5 -.5 (2.5 0.4) 2.5 | \rc 2 :1 3.5`)
  const timeline = scoreTimeline(score, 0)
  assert.deepEqual(
    timeline.targets.map((t) => [t.bar, t.midi]),
    [
      [1, 45],
      [1, 47],
      [2, 48],
      [1, 45],
      [1, 47],
      [2, 48],
    ],
  )
  assert.equal(timeline.excluded.length, 2)
  assert.equal(score.tracks[0].staves[0].bars[0].voices[0].beats[2].notes.length, 2)
})
test('repeated figures use recurring first notes even with missing pull-offs and a late slowdown', () => {
  const part = '15.1{h} 12.1 15.2 12.1'
  const score = fixture(
    '\\title "Drill" . :16 ' +
      Array(4).fill(part).join(' ') +
      ' | :16 ' +
      Array(4).fill(part).join(' ') +
      ' | :1 15.1',
  )
  const notes: PlayedNote[] = []
  let time = 1200
  for (let i = 0; i < 8; i++) {
    const gap = i < 4 ? 150 : 180
    ;[79, 76, 74, 76].forEach((m, j) => {
      if (!(j === 1 && i % 2)) notes.push(tone(m, time + j * gap))
    })
    time += 4 * gap
  }
  notes.push(tone(79, time))
  const c = review(take(notes), score, { from: 1, to: 3 }).comparison!
  const run = c.figures[0]
  assert.equal(run.count, 8)
  assert.equal(run.startTick, 0)
  assert.equal(run.endTick, 8 * 960)
  assert.equal(run.bpm, 90.9)
  assert.equal(run.firstBpm, 100)
  assert.equal(run.lastBpm, 83.3)
  assert.deepEqual(
    run.slots.map((s) => s.hits),
    [8, 4, 8, 8],
  )
  assert.equal(run.slots[1].articulation, '勾弦')
  assert.equal(c.missed, 4)
})
test('a single bend and a connected slide each use the entire measured pitch path', async () => {
  const score = fixture(String.raw`\title "Moves" . :2 12.3{b (0 4 0)} 10.2{sl} | :1 15.2`)
  const path = [67, 68, 69, 68, 67, 69, 70, 71, 72, 73, 74]
  const pcm = new Int16Array(48000 * path.length * 0.2)
  for (let i = 0; i < pcm.length; i++) {
    const f = 440 * 2 ** ((path[Math.floor(i / 9600)] - 69) / 12)
    pcm[i] = Math.round(14000 * Math.sin((i * 2 * Math.PI * f) / 48000))
  }
  const notes = await detectNotes(pcm, 48000)
  const frames = await pitchFrames(pcm, 48000)
  const data = take(notes, 2200)
  const opts = { from: 1, to: 2 }
  const c = review(data, score, opts, frames).comparison!
  assert.equal(c.targets, 2)
  assert.equal(noteAt(score, c.events[1].position).fret, 10)
  assert.equal(noteAt(score, c.events[1].landing!).fret, 15)
  assert.equal(c.events[1].landing?.bar, 2)
  assert.deepEqual(
    c.events.map((e) => e.status),
    ['hit', 'hit'],
  )
  assert.equal(c.extra.length, 0)
  assert.equal(review(data, score, opts).comparison!.uncertain, 2)
  const low = frames.map((f) => (f.ms < 900 && f.midi >= 69 ? { ...f, hz: tone(68, 0).hz, midi: 68 } : f))
  assert.equal(review(data, score, opts, low).comparison!.events[0].status, 'wrong')
})
test('sub-octave transient refinement is non-mutating and preserves sustained octave changes', () => {
  const notes = [tone(55, 0, 50), tone(67, 50, 150), tone(55, 200, 150), tone(67, 350, 180)]
  const frames: Frame[] = Array.from({ length: 53 }, (_, i) => ({
    ms: i * 10,
    db: -15,
    hz: 196,
    midi: 55,
    clarity: 1,
  }))
  assert.deepEqual(
    refineAttacks(notes, frames).map((n) => n.startMs),
    [0, 200, 350],
  )
  assert.equal(notes[1].startMs, 50)
})
test('invalid times, recording format, targets and unsupported clock requests are rejected', () => {
  const data = take(perform())
  const s = scale()
  assert.throws(() => review({ ...data, format: 'other' }, s), /notes.json/)
  assert.throws(() => review(data, s, { track: -1 }), /音轨/)
  assert.throws(() => review(data, s, { startMs: 400, endMs: 300 }), /起止/)
  assert.throws(() => review(data, s, { mode: 'playback' }), /播放记录/)
  assert.throws(() => review(data, s, { latencyMs: 20 }), /播放延迟/)
  assert.throws(() => review(data, s, { subdivision: 0 }), /每拍/)
})
test('review command reads a take offline, exports JSON and never overwrites an existing file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'muse-review-'))
  const song = join(dir, 'ref.gp'),
    path = join(dir, 'notes.json'),
    out = join(dir, 'report.json')
  writeFileSync(song, gp(scale()))
  const json = JSON.stringify(take(perform()))
  writeFileSync(path, json)
  const command = (file: string) =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', 'review', dir, song, '--bars', '1', '--out', file],
      { encoding: 'utf8' },
    )
  const result = command(out)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).comparison.bpm, 120)
  assert.equal(command(path).status, 1)
  assert.equal(readFileSync(path, 'utf8'), json)
})

test('playback counts mistuned and extra attacks at the edges, not just within two hits', () => {
  const data = {
    ...take(
      [tone(59, 320, 50), tone(57, 400), ...perform().slice(1, -1), tone(66, 2150), tone(70, 2220)],
      2400,
    ),
    reference,
  }
  const c = review(data, scale()).comparison!
  assert.deepEqual(
    c.events.filter((e) => e.status === 'wrong').map((e) => e.heardMs),
    [400, 2150],
  )
  assert.deepEqual(
    c.extra.map((n) => n.ms),
    [320, 2220],
  )
})

test('a late loop reset cannot create an attack just past the requested phrase or duplicate an early pickup', () => {
  const score = fixture(
    String.raw`\title "Loop study" \tempo 150 . :8 2.5 2.5 0.5 0.5 0.5 0.5 0.5 0.5 | :1 0.5`,
  )
  const pass = (base: number) =>
    Array.from({ length: 8 }, (_, i) => ({
      ms: base + i * 100,
      tick: 961 + i * 240,
      playing: true,
      seek: i === 0,
    }))
  const positions = [
    { ms: 0, tick: 961, playing: false, loop: { startTick: 960, endTick: 2879 } },
    ...pass(200),
    ...pass(1010),
    { ms: 1820, tick: 961, playing: false },
  ]
  const notes = [200, 400, 600, 800, 970, 1210, 1410, 1610].map((ms) => tone(45, ms))
  const input = { ...take(notes, 2000), reference: { ...reference, title: 'Loop study', positions } }
  const c = review(input, score).comparison!
  assert.deepEqual(
    c.bars.map((b) => [b.bar, b.targets, b.hits]),
    [
      [1, 4, 4],
      [1, 4, 4],
    ],
  )
  assert.deepEqual(
    c.events.map((e) => e.heardMs),
    notes.map((n) => n.startMs),
  )
  assert.deepEqual(c.extra, [])
  assert.equal(c.events[4].offsetMs, -40)
  assert.equal(c.events[0].beat, 2)
  assert.throws(
    () => clockRuns([{ ms: 0, tick: 0, playing: true, loop: { startTick: 200, endTick: 5 } }], 3000),
    /循环位置/,
  )
})
test('legacy clock recordings preserve the old bar range, and disabling a new loop releases its end', () => {
  const s = fixture(String.raw`\title "Sections" \tempo 120 . :4 0.5 2.5 3.5 5.5 | :4 0.1 0.1 0.1 0.1`)
  const ref = { ...reference, title: 'Sections', range: { from: 1, to: 1 } }
  const input = take([], 3300)
  const c = review({ ...input, reference: { ...ref, positions: clock(100) } }, s).comparison!
  assert.deepEqual(
    c.events.map((e) => e.bar),
    [1, 1, 1, 1],
  )
  const positions = [
    { ms: 0, tick: 0, playing: false, loop: { startTick: 0, endTick: 3839 } },
    ...clock(100).slice(0, 8),
    { ms: 2100, tick: 3840, playing: true, loop: null },
    { ms: 2350, tick: 4320, playing: true },
    { ms: 2600, tick: 4800, playing: true },
  ]
  const next = review({ ...input, reference: { ...ref, positions } }, s).comparison!
  assert.deepEqual(
    next.bars.map((b) => [b.bar, b.targets]),
    [
      [1, 4],
      [2, 2],
    ],
  )
})

test('segment statistics distinguish interrupted loops from missed notes and use complete runs for tempo', () => {
  const score = scale()
  const positions = [
    { ms: 0, tick: 0, playing: false, loop: { startTick: 0, endTick: 3839 } },
    ...clock(300).slice(0, 8),
    ...Array.from({ length: 5 }, (_, i) => ({
      ms: 2300 + i * 300,
      tick: i * 480,
      playing: true,
      seek: i === 0,
    })),
    { ms: 3540, tick: 1920, playing: false },
  ]
  const notes = [...perform(300), ...perform(2300, 300).slice(0, 5)]
  notes.splice(5, 1)
  const data = { ...take(notes, 3900), reference: { ...reference, positions } }
  const c = review(data, score).comparison!
  assert.equal(c.segments.length, 2)
  assert.deepEqual(
    c.segments.map((s) => [s.complete, s.bpm, s.hits, s.targets, s.loopTargets]),
    [
      [true, 120, 7, 8, 8],
      [false, 100, 5, 5, 8],
    ],
  )
  assert.equal(c.hits, 12)
  assert.equal(c.targets, 13)
  assert.equal(c.bpm, 120)
  const clipped = review(data, score, { startMs: 2300 }).comparison!
  assert.equal(clipped.segments[0].pass, 2)
  assert.equal(clipped.bpm, 100)
  assert.equal(clipped.segments[0].complete, false)
})

test('a bend and slide three minutes into 44.1 kHz audio align to the same frames as 48 kHz', async () => {
  const score = fixture(String.raw`\title "Long recording" . :2 12.3{b (0 4 0)} 10.2{sl} | :1 15.2`)
  const path = [67, 68, 69, 68, 67, 69, 70, 71, 72, 73, 74]
  for (const rate of [44100, 48000]) {
    const skip = 180
    const length = rate / 5
    const pcm = new Int16Array(rate * skip + length * path.length)
    for (let i = 0; i < path.length * length; i++) {
      const hz = 440 * 2 ** ((path[Math.floor(i / length)] - 69) / 12)
      pcm[skip * rate + i] = Math.round(14000 * Math.sin((i * 2 * Math.PI * hz) / rate))
    }
    const frames = await pitchFrames(pcm, rate)
    const notes = await detectNotes(pcm, rate)
    const data = { ...take(notes, 182200), sampleRate: rate }
    const c = review(data, score, { from: 1, to: 2 }, frames).comparison!
    assert.equal(frames.length, 18220)
    assert.equal(frames[18000].ms, 180000)
    assert.equal(frames[18000].midi, path[0])
    assert.ok(Math.abs(notes[0].startMs - 180000) <= 10)
    assert.deepEqual(
      c.events.map((e) => e.status),
      ['hit', 'hit'],
    )
    assert.ok(c.events.every((e) => Number.isFinite(e.levelDb)))
  }
})
