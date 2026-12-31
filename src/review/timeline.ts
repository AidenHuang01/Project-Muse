import { midi } from '@coderline/alphatab'
import { practiceSteps } from '../practice'
import { classify } from '../guitar'
import { check, scope, type Score } from '../score'
import type { Technique } from '../technique'
import type { Reference } from '../takes'

export const quarter = 960

export type Target = {
  tick: number
  end: number
  bar: number
  barTick: number
  tempo: number
  midi: number
  string: number
  fret: number
  technique?: Omit<Technique, 'landing'>
  articulation?: string
  expectedMs?: number
}

export type Passage = {
  targets: Target[]
  excluded: { start: number; end: number; reason: string }[]
  pass: number
  startMs: number
  endMs: number
}

export function scoreTimeline(score: Score, track: number, from = 1, to = score.masterBars.length) {
  const selected = scope(score, { track, from, to })
  check(
    selected.staves.some((s) => !s.isPercussion && s.tuning.length),
    '请选吉他或其他有弦音轨',
  )
  const generator = new midi.MidiFileGenerator(
    score,
    null,
    new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()),
  )
  generator.generate()
  const cache = generator.tickLookup
  const bars = cache.masterBars
  const targets: Target[] = []
  const excluded: Passage['excluded'] = []
  // Use the same expanded tick positions as the player. A measure may occur
  // multiple times with the same printed number but a different start tick.
  const steps = practiceSteps(cache, track)
  let index = 0
  for (const bar of bars) {
    const number = bar.masterBar.index + 1
    const included = number >= from && number <= to
    while (index < steps.length && steps[index].tick < bar.end) {
      const { tick, end, note, technique } = steps[index++]
      if (!included || note.beat.graceType) continue
      if (technique?.landing && technique.landing.beat.voice.bar.index + 1 > to) continue
      const previous = targets.at(-1)
      // Keep the model's cyclic Note references out of the JSON report.
      const gesture = technique && {
        name: technique.name,
        kind: technique.kind,
        pitches: technique.pitches,
        openStart: technique.openStart,
        openEnd: technique.openEnd,
      }
      if (note.isTieDestination) {
        if (previous && previous.end === tick && note.tieOrigin?.realValue === previous.midi && gesture) {
          previous.technique = gesture
          previous.end = end
        }
        continue
      }
      const origin = note.hammerPullOrigin
      targets.push({
        tick,
        end,
        bar: number,
        barTick: bar.start,
        tempo: bar.tempoChanges.filter((c) => c.tick <= tick).at(-1)?.tempo ?? score.tempo,
        midi: note.realValue,
        string: note.beat.voice.bar.staff.tuning.length + 1 - note.string,
        fret: note.fret,
        technique: gesture,
        articulation: origin
          ? origin.realValue < note.realValue
            ? '击弦'
            : '勾弦'
          : note.isPalmMute
            ? '闷音'
            : undefined,
      })
    }
    if (!included) continue
    for (let slice = bar.firstBeat; slice; slice = slice.nextBeat) {
      const beats = slice.highlightedBeats.filter((b) => b.beat.voice.bar.staff.track.index === track)
      const kind = classify(beats.flatMap((b) => b.beat.notes))
      if (kind !== '和弦' && kind !== '特殊奏法') continue
      const start = bar.start + slice.start,
        end = bar.start + slice.end
      const last = excluded.at(-1)
      if (last?.end === start && last.reason === kind) last.end = end
      else excluded.push({ start, end, reason: kind })
    }
  }
  return { targets, excluded }
}

type Point = Reference['positions'][number]
type Run = { points: Point[]; endMs: number }

// Pauses, manual seeks and loop restarts must never produce a fictitious beat
// between the last tick of one pass and the first tick of the next one.
export function clockRuns(positions: Point[], durationMs: number) {
  const runs: Run[] = []
  let points: Point[] = []
  const close = (ms: number) => {
    if (points.length >= 2) runs.push({ points, endMs: Math.min(points.at(-1)!.ms + 220, ms) })
    points = []
  }
  let prevMs = -1
  for (const p of positions) {
    check(
      Number.isFinite(p.tick) &&
        Number.isFinite(p.ms) &&
        p.ms >= prevMs &&
        p.ms >= 0 &&
        typeof p.playing === 'boolean',
      '播放采样无效',
    )
    prevMs = p.ms
    const last = points.at(-1)
    if (
      !p.playing ||
      p.seek ||
      (last &&
        (p.tick < last.tick || p.ms - last.ms > 650 || p.tick - last.tick > 12 * (p.ms - last.ms) + 120))
    )
      close(p.ms)
    if (!p.playing) continue
    if (points.length && (p.ms <= last!.ms || p.tick === last!.tick)) continue
    points.push(p)
  }
  close(durationMs)
  return runs
}

export function timedPassages(
  score: ReturnType<typeof scoreTimeline>,
  runs: Run[],
  startMs: number,
  endMs: number,
  latency: number,
) {
  const passages: Passage[] = []
  for (const [index, { points, endMs: stop }] of runs.entries()) {
    const first = points[0],
      last = points.at(-1)!
    const start = Math.max(startMs, first.ms + latency - 100),
      end = Math.min(endMs, stop + latency)
    if (start >= end) continue
    const targets: Target[] = []
    let i = 1
    for (const target of score.targets) {
      if (target.tick < first.tick - 960) continue
      if (target.tick > last.tick + 1920) break
      while (i < points.length - 1 && points[i].tick < target.tick) i++
      const a = points[i - 1],
        b = points[i]
      const expectedMs = Math.round(
        a.ms + ((target.tick - a.tick) * (b.ms - a.ms)) / (b.tick - a.tick) + latency,
      )
      if (expectedMs >= start && expectedMs < end) targets.push({ ...target, expectedMs })
    }
    if (!targets.length) continue
    const tail = targets.at(-1)!
    const tailDuration =
      ((tail.end - tail.tick) * (points[i].ms - points[i - 1].ms)) / (points[i].tick - points[i - 1].tick)
    passages.push({
      targets,
      pass: index + 1,
      startMs: Math.max(start, targets[0].expectedMs! - 180),
      endMs: Math.min(end, tail.expectedMs! + Math.max(180, tailDuration)),
      excluded: score.excluded.filter((g) => g.start <= last.tick && g.end >= first.tick),
    })
  }
  return passages
}
