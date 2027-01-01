import { importer, Settings } from '@coderline/alphatab'
import { PitchDetector } from 'pitchy'
import { gp, load } from './score'
import { pitchName } from './technique'

export type PositionHint = { string: number; fret: number }
export type PlayedNote = {
  startMs: number
  durationMs: number
  midi: number
  name: string
  hz: number
  cents: number
  clarity: number
  estimatedTab?: PositionHint
}
export type Frame = { ms: number; db: number; midi: number; hz: number; clarity: number }
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]

// Measure the actual PCM with overlapping windows. The UI level meter has
// too low a sampling frequency for short notes or repeated attacks.
export async function pitchFrames(pcm: Int16Array, rate: number) {
  const stride = Math.max(1, Math.round(rate / 12000))
  const hzRate = rate / stride
  const samples = new Float32Array(Math.floor(pcm.length / stride))
  for (let i = 0; i < samples.length; i++) {
    let sum = 0
    for (let j = 0; j < stride; j++) sum += pcm[i * stride + j]
    samples[i] = sum / (stride * 32768)
  }
  const size = 512
  const detector = PitchDetector.forFloat32Array(size)
  const frames: Frame[] = []
  const win = new Float32Array(size)
  // Anchor each 10 ms boundary to the sample clock. Rounding the interval
  // once at 44.1 kHz drifts by 136 ms per minute after downsampling.
  for (let index = 0; ; index++) {
    const pos = Math.round((index * hzRate) / 100)
    if (pos >= samples.length) break
    const end = Math.min(samples.length, Math.round(((index + 1) * hzRate) / 100))
    if (frames.length % 350 === 0) await new Promise<void>((resolve) => setImmediate(resolve))
    const from = pos - size / 2
    if (from < 0 || from + size > samples.length) win.fill(0)
    win.set(samples.subarray(Math.max(0, from), from + size), Math.max(0, -from))
    let energy = 0
    for (let j = pos; j < end; j++) energy += samples[j] ** 2
    const db = 10 * Math.log10(energy / (end - pos))
    const [hz, clarity] = db > -60 ? detector.findPitch(win, hzRate) : [0, 0]
    const midi = hz >= 48 && hz <= 1600 && clarity >= 0.85 ? Math.round(69 + 12 * Math.log2(hz / 440)) : 0
    frames.push({ ms: index * 10, db, midi, hz, clarity })
  }
  return frames
}

export async function detectNotes(pcm: Int16Array, rate: number) {
  const frames = await pitchFrames(pcm, rate)
  const duration = Math.round((1000 * pcm.length) / rate)
  const notes: PlayedNote[] = []
  let run: Frame[] = []
  function finish() {
    if (run.length >= 4) {
      const first = run[0],
        last = run.at(-1)!
      const hz = median(run.map((f) => f.hz))
      const midi = first.midi
      notes.push({
        startMs: first.ms,
        durationMs: Math.min(last.ms + 10, duration) - first.ms,
        midi,
        name: pitchName(midi),
        hz: +hz.toFixed(2),
        cents: Math.round(1200 * Math.log2(hz / 440) + 100 * (69 - midi)),
        clarity: +median(run.map((f) => f.clarity)).toFixed(3),
      })
    }
    run = []
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    if (!f.midi) continue
    const last = run.at(-1)
    if (last) {
      const gap = f.ms - last.ms
      // A fresh attack can obscure pitch for a couple of frames.
      const reattack =
        run.length >= 6 && gap <= 30 && f.db - last.db > 7 && (frames[i + 1]?.db ?? -100) > last.db + 5
      // A single lost 10 ms USB/browser buffer can invalidate several
      // overlapping windows. Bridge only a matching pitch at a similar level.
      const dropout = gap <= 50 && f.midi === last.midi && Math.abs(f.db - last.db) < 3
      if ((gap > 30 && !dropout) || reattack) finish()
      else if (last.midi !== f.midi) {
        if (frames[i + 1]?.midi === last.midi) continue
        finish()
      }
    }
    run.push(f)
  }
  finish()
  return notes
}

// Choose a plausible path from sounding pitches. Strings in this file use
// player numbering (1 = thinnest). These are suggestions, not observations.
export function suggestTab(notes: PlayedNote[], tuning: number[]) {
  type State = PositionHint & { cost: number; prev?: State; note: PlayedNote }
  let states: State[] = []
  for (const note of notes) {
    const options: State[] = []
    for (const [i, open] of tuning.entries()) {
      const fret = note.midi - open
      if (fret < 0 || fret > 24) continue
      let prev: State | undefined
      let cost = states.length ? Infinity : 0
      for (const p of states) {
        const distance = Math.abs(p.string - i - 1)
        const shift = p.fret && fret ? Math.abs(p.fret - fret) : 0
        const penalty =
          shift * 0.45 + Math.max(0, shift - 3) ** 2 + distance * 0.8 + Math.max(0, distance - 1)
        const total = p.cost + (note.startMs - p.note.startMs - p.note.durationMs > 450 ? 0 : penalty)
        if (total < cost) {
          cost = total
          prev = p
        }
      }
      options.push({
        string: i + 1,
        fret,
        cost: cost + Math.max(0, fret - 12) * 0.45 + fret * 0.04,
        prev,
        note,
      })
    }
    if (options.length) states = options
  }
  let best: State | undefined = states.sort((a, b) => a.cost - b.cost)[0]
  while (best) {
    best.note.estimatedTab = { string: best.string, fret: best.fret }
    best = best.prev
  }
}

// Keep exact millisecond timings in JSON. Only the printable draft uses
// a straight 32nd-note grid anchored at the first playable attack.
export function draftGp(notes: PlayedNote[], tuning: number[], bpm: number, stamp: string) {
  const playable = notes.filter((n) => n.estimatedTab)
  if (!playable.length) return null
  const unit = 60000 / bpm / 8
  const grid = (ms: number) => Math.round((ms - playable[0].startMs) / unit)
  let cursor = 0
  const tex: string[] = []
  const expected: number[] = []
  function emit(length: number, tab?: PositionHint) {
    let tie = false
    while (length > 0) {
      if (cursor && cursor % 32 === 0) tex.push('|')
      const count = [32, 16, 8, 4, 2, 1].find((n) => n <= length && cursor % n === 0)!
      tex.push(':' + 32 / count, tab ? (tie ? '-' : tab.fret) + '.' + tab.string : 'r')
      cursor += count
      length -= count
      tie = true
    }
  }
  for (let i = 0; i < playable.length; i++) {
    const n = playable[i]
    const start = grid(n.startMs)
    if (start < cursor) continue
    emit(start - cursor)
    const end = Math.min(
      grid(n.startMs + n.durationMs),
      playable[i + 1] ? grid(playable[i + 1].startMs) : Infinity,
    )
    emit(Math.max(1, end - start), n.estimatedTab)
    expected.push(n.midi)
  }
  if (cursor % 32) emit(32 - (cursor % 32))
  const parser = new importer.AlphaTexImporter()
  const strings = tuning.map((m) => pitchName(m).replace('♯', '#')).join(' ')
  parser.initFromString(
    '\\title "Guitar Take ' + stamp + '" \\tempo ' + bpm + ' \\tuning ' + strings + ' . ' + tex.join(' '),
    new Settings(),
  )
  const bytes = gp(parser.readScore())
  const check = load(bytes)
  const pitches = check.tracks[0].staves[0].bars.flatMap((b) =>
    b.voices[0].beats.flatMap((t) => t.notes.filter((n) => !n.isTieDestination).map((n) => n.realValue)),
  )
  if (pitches.length !== expected.length || pitches.some((p, i) => p !== expected[i]))
    throw Error('转谱回读时音高不一致')
  return { bytes, count: pitches.length, offsetMs: playable[0].startMs }
}
