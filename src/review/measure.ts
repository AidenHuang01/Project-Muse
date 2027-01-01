import type { PlayedNote } from '../transcribe'
import { median, type Anchor, fitLine, nearby } from './align'
import { quarter } from './timeline'
import type { Selection } from '../address'

const round = (value: number) => Math.round(value * 10) / 10

// Descriptive statistics are available even when there's no reference GP.
// In particular, a stream of onsets alone cannot disambiguate half/double
// time or triplets. Require an explicit subdivision for this conversion.
export function activity(notes: PlayedNote[], subdivision?: number) {
  const intervals = notes.slice(1).map((n, i) => n.startMs - notes[i].startMs)
  const period = median(intervals)
  let fastest: { startMs: number; endMs: number; notesPerSecond: number } | undefined
  for (let i = 4; i < notes.length; i++) {
    const startMs = notes[i - 4].startMs,
      endMs = notes[i].startMs
    const notesPerSecond = round(4000 / (endMs - startMs))
    if (!fastest || notesPerSecond > fastest.notesPerSecond) fastest = { startMs, endMs, notesPerSecond }
  }
  const total = intervals.reduce((s, n) => s + n, 0)
  const spread = median(intervals.map((x) => Math.abs(x - period)))
  const steady = intervals.filter((x) => Math.abs(x - period) <= period * 0.25).length
  const conditionalBpm =
    subdivision && intervals.length >= 4 && steady >= intervals.length * 0.7
      ? round(60000 / (period * subdivision))
      : undefined
  return {
    attacks: notes.length,
    firstMs: notes[0]?.startMs,
    lastMs: notes.at(-1)?.startMs,
    notesPerSecond: total ? round((1000 * intervals.length) / total) : undefined,
    medianIntervalMs: period || undefined,
    medianDeviationMs: period ? spread : undefined,
    fastest,
    subdivision,
    conditionalBpm,
  }
}

export function tempo(points: Anchor[]) {
  if (points.length < 3) return
  const first = points[0],
    last = points.at(-1)!
  if (last.tick - first.tick < quarter * 0.75) return
  const fit = fitLine(points)
  if (!fit) return
  const usable = points.filter(
    (p) => Math.abs(p.ms - fit.offset - fit.slope * p.tick) < Math.max(80, fit.slope * quarter * 0.28),
  )
  if (usable.length < 3 || usable.length < points.length * 0.6) return
  const clean = fitLine(usable)
  return clean ? round(60000 / (quarter * clean.slope)) : undefined
}

// Use elapsed quarter notes between matched attacks; no score tempo,
// scheduled playback speed or draft metadata enters this measurement.
export function elapsedTempo(points: Anchor[]) {
  if (points.length < 3) return
  const first = points[0],
    last = points.at(-1)!
  const beats = (last.tick - first.tick) / quarter
  const bpm = (60000 * beats) / (last.ms - first.ms)
  return beats >= 0.75 && bpm >= 25 && bpm <= 375 ? round(bpm) : undefined
}

export type BeatInterval = {
  bar: number
  beat: number
  pass: number
  startMs: number
  endMs: number
  bpm: number
}

export function beatIntervals(points: (Anchor & { barTick: number; bar: number })[], pass: number) {
  const result: BeatInterval[] = []
  const anchors = new Map(points.map((p) => [p.tick, p]))
  for (const p of points) {
    const next = anchors.get(p.tick + quarter)
    if (!next || (p.tick - p.barTick) % quarter !== 0) continue
    const bpm = round(60000 / (next.ms - p.ms))
    if (bpm < 25 || bpm > 375) continue
    const local = fitLine(nearby(points, p.tick))
    if (local && Math.abs((next.ms - p.ms) / (local.slope * quarter) - 1) > 0.42) continue
    result.push({
      bar: p.bar,
      pass,
      beat: 1 + (p.tick - p.barTick) / quarter,
      startMs: p.ms,
      endMs: next.ms,
      bpm,
    })
  }
  return result
}

export type Event = {
  position: Selection
  landing?: Selection
  bar: number
  pass: number
  tick: number
  beat: number
  target: string
  midi: number
  string: number
  fret: number
  articulation?: string
  status: 'hit' | 'missed' | 'wrong' | 'uncertain'
  reason?: string
  expectedMs?: number
  heardMs?: number
  heard?: string
  cents?: number
  offsetMs?: number
  levelDb?: number
  endMs?: number
  onTime?: boolean
  targetBpm: number
}

export function counts(events: Event[]) {
  const hits = events.filter((e) => e.status === 'hit').length
  const wrong = events.filter((e) => e.status === 'wrong').length
  const missed = events.filter((e) => e.status === 'missed').length
  const timed = events.filter((e) => e.offsetMs !== undefined)
  const offsets = timed.map((e) => Math.abs(e.offsetMs!))
  return {
    targets: events.length,
    hits,
    wrong,
    missed,
    uncertain: events.length - hits - wrong - missed,
    hitRate: events.length ? round((100 * hits) / events.length) : undefined,
    timed: timed.length,
    onTime: timed.filter((e) => e.onTime).length,
    medianAbsMs: offsets.length ? median(offsets) : undefined,
  }
}

export function perBar(events: Event[], pass: number) {
  const bars = []
  for (let i = 0; i < events.length;) {
    const first = events[i]
    let j = i + 1
    while (j < events.length && events[j].bar === first.bar && events[j].tick > events[j - 1].tick) j++
    const entries = events.slice(i, j)
    const anchors = entries.filter(isAnchor).map((e) => ({ tick: e.tick, ms: e.heardMs! }))
    const next = events[j]
    if (next && isAnchor(next) && next.tick - entries.at(-1)!.tick <= quarter * 2) {
      anchors.push({ tick: next.tick, ms: next.heardMs! })
    }
    const startMs = entries.find((e) => e.heardMs !== undefined || e.expectedMs !== undefined)
    const stats = counts(entries)
    bars.push({
      bar: first.bar,
      pass,
      startMs: startMs?.heardMs ?? startMs?.expectedMs,
      bpm: tempo(anchors),
      scoreBpm: first.targetBpm,
      ...stats,
    })
    i = j
  }
  return bars
}

export function isAnchor(e: Event) {
  return e.heardMs !== undefined && e.cents !== undefined && Math.abs(e.cents) <= 55
}

// Identify repeated, evenly subdivided beat patterns using only the
// reference. Use the recurring first note as the pulse, independently
// of whether the intervening hammer-ons or pull-offs were detected.
export function repeatedFigures(events: Event[]) {
  const figures = []
  for (let i = 0; i < events.length;) {
    const first = events[i]
    let size = 1
    while (i + size < events.length && events[i + size].tick < first.tick + quarter) size++
    const unit = events.slice(i, i + size)
    if (
      size < 2 ||
      size > 8 ||
      !Number.isInteger(first.beat) ||
      unit.some((e, k) => Math.abs(e.tick - first.tick - (k * quarter) / size) > 1)
    ) {
      i++
      continue
    }
    let count = 1
    while (
      unit.every((e, k) => {
        const candidate = events[i + count * size + k]
        return candidate && candidate.tick === e.tick + count * quarter && candidate.midi === e.midi
      })
    )
      count++
    if (count < 3) {
      i++
      continue
    }
    const after = i + count * size
    const points: Anchor[] = []
    for (let j = i; j <= after; j += size) {
      const e = events[j]
      if (e && e.tick === first.tick + ((j - i) / size) * quarter && isAnchor(e))
        points.push({ tick: e.tick, ms: e.heardMs! })
    }
    const bpm = elapsedTempo(points)
    if (bpm) {
      const split = Math.floor((points.length - 1) / 2)
      const slots = unit.map((e, k) => {
        const instances = Array.from({ length: count }, (_, j) => events[i + j * size + k])
        const levels = instances.flatMap((t) => (t.levelDb !== undefined && isAnchor(t) ? [t.levelDb] : []))
        return {
          target: e.target,
          articulation: e.articulation,
          hits: instances.filter((t) => t.status === 'hit').length,
          medianDb: levels.length ? median(levels) : undefined,
        }
      })
      figures.push({
        bar: first.bar,
        toBar: events[after - 1].bar,
        beat: first.beat,
        pass: first.pass,
        startTick: first.tick,
        endTick: first.tick + count * quarter,
        startMs: points[0].ms,
        endMs: points.at(-1)!.ms,
        bpm,
        firstBpm: elapsedTempo(points.slice(0, split + 1)),
        lastBpm: elapsedTempo(points.slice(split)),
        count,
        anchors: points.length,
        slots,
      })
    }
    i = after
  }
  return figures
}
