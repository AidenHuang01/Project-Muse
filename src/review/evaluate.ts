import { Motion, describe, pitchName } from '../technique'
import type { PlayedNote, Frame } from '../transcribe'
import { align, centsOff, closestPitch, fitLine, median, nearby, predict, type Anchor } from './align'
import { beatIntervals, elapsedTempo, isAnchor, perBar, repeatedFigures, type Event } from './measure'
import { quarter, type Passage, type Target } from './timeline'

function gesture(t: Target, frames: Frame[], start: number, end: number) {
  if (!frames.length) return { status: 'uncertain', reason: '需要原始 WAV 核对技巧' } as const
  const motion = new Motion(t.technique!)
  const first = Math.max(0, Math.floor(start / 10) - 3)
  const last = Math.min(frames.length, Math.ceil(end / 10))
  for (let i = first; i < last; i += 2) {
    const { ms, db, midi, hz } = frames[i]
    if (ms < start || ms >= end) continue
    const pitch = midi
      ? { midi, hz, cents: Math.round(1200 * Math.log2(hz / 440) + 100 * (69 - midi)) }
      : null
    if (motion.read({ db, pitch })) return { status: 'hit' } as const
  }
  const { heard, reason } = motion.failure()
  return { status: heard ? 'wrong' : 'uncertain', reason } as const
}

// In free playing, compare to a local even pulse, not a rigid click over
// the whole song. Don't force unreliable estimates across long silences.
function localTime(t: Target, anchors: Anchor[]) {
  const near = nearby(anchors, t.tick)
  const fit = near.length >= 3 ? fitLine(near) : undefined
  if (!fit) return
  return { ms: Math.round(predict(fit, t.tick)), slope: fit.slope }
}

function measuredLevel(frames: Frame[], start: number, end: number) {
  if (!frames.length) return
  const db = frames
    .slice(Math.floor(start / 10), Math.ceil(Math.min(start + 100, end) / 10))
    .map((f) => f.db)
    .filter(Number.isFinite)
  return db.length ? Math.round(median(db)) : undefined
}

// A trace can lock to the sub-octave for a few frames at a strong attack.
// Treat a short octave transition with no second energy onset as one event.
// The original transcription on disk is never changed.
export function refineAttacks(notes: PlayedNote[], frames: Frame[]) {
  if (!frames.length) return notes
  const result: PlayedNote[] = []
  for (const n of notes) {
    let start = n.startMs
    const chunk = Math.floor(start / 10)
    const a = frames[chunk],
      b = frames[chunk + 1]
    if (b?.midi === n.midi && a && b.db - a.db > 8) start = b.ms
    const prev = result.at(-1)
    if (
      prev &&
      prev.durationMs <= 70 &&
      n.durationMs >= 80 &&
      Math.abs(n.midi - prev.midi) === 12 &&
      Math.abs(prev.cents - n.cents) < 20 &&
      start - prev.startMs - prev.durationMs <= 10 &&
      a &&
      Math.abs(a.db - (frames[chunk - 1]?.db ?? -100)) < 3 &&
      Math.abs(a.db - (frames[chunk - 3]?.db ?? -100)) < 4
    ) {
      start = prev.startMs
      result.pop()
    }
    result.push(
      start === n.startMs ? n : { ...n, startMs: start, durationMs: n.durationMs + n.startMs - start },
    )
  }
  return result
}

export function evaluate(passage: Passage, allNotes: PlayedNote[], frames: Frame[], locate: boolean) {
  const { targets, pass, startMs, endMs, excluded } = passage
  const notes = allNotes.filter((n) => n.startMs >= startMs && n.startMs < endMs)
  const { pairs, anchors } = align(targets, notes, locate)
  const first = locate ? pairs.findIndex((j) => j >= 0) : 0
  let last = targets.length - 1
  if (locate) while (last >= 0 && pairs[last] < 0) last--
  if (first < 0 || last < 0) return
  const events: Event[] = []
  const matched = new Set<number>()
  const suppressed: { start: number; end: number }[] = []
  const pulsePoints: (Anchor & { barTick: number; bar: number })[] = []
  for (let i = first; i <= last; i++) {
    const t = targets[i]
    const n = notes[pairs[i]]
    const next = targets[i + 1]
    const clock = t.expectedMs !== undefined
    const timing = localTime(t, anchors)
    const expectedMs = t.expectedMs ?? timing?.ms
    const interval =
      clock && next
        ? next.expectedMs! - expectedMs!
        : Math.min(t.end - t.tick, (next?.tick ?? Infinity) - t.tick) * (timing?.slope ?? 0)
    const event: Event = {
      position: t.position,
      landing: t.landing,
      status: 'missed',
      bar: t.bar,
      pass,
      tick: t.tick,
      beat: 1 + (t.tick - t.barTick) / quarter,
      target: t.technique ? describe(t.technique) : pitchName(t.midi),
      midi: closestPitch(t),
      string: t.string,
      fret: t.fret,
      articulation: t.articulation,
      expectedMs,
      targetBpm: t.tempo,
    }
    events.push(event)
    if (!n) continue
    matched.add(pairs[i])
    const end = n.startMs + n.durationMs
    event.heardMs = n.startMs
    event.endMs = end
    event.heard = pitchName(n.midi)
    event.cents = centsOff(t, n)
    event.levelDb = measuredLevel(frames, n.startMs, end)
    if (t.technique) {
      const start = n.startMs - (t.technique.openStart ? 150 : 30)
      const nextAttack = notes[pairs[i + 1]]?.startMs ?? Infinity
      const duration =
        (t.end - t.tick) *
        (clock && next ? interval / (next.tick - t.tick) : (timing?.slope ?? 60000 / (quarter * t.tempo)))
      const finish = Math.min(endMs, nextAttack, Math.max(end, n.startMs + duration + 25))
      const result = gesture(t, frames, start, finish)
      event.endMs = Math.round(finish)
      event.status = result.status
      if ('reason' in result) event.reason = result.reason
      suppressed.push({ start, end: finish })
    } else if (
      (n.clarity < 0.92 && n.durationMs <= 80) ||
      (Math.abs(event.cents) > 1150 && n.durationMs <= 100)
    ) {
      event.status = 'uncertain'
      event.reason = '短音或八度跳变待核对'
    } else if (Math.abs(event.cents) <= 30) event.status = 'hit'
    else {
      event.status = 'wrong'
      event.reason = n.midi === t.midi ? (n.cents > 0 ? '偏高' : '偏低') : '音高不同'
    }
    if (isAnchor(event)) pulsePoints.push({ tick: t.tick, ms: n.startMs, bar: t.bar, barTick: t.barTick })
    if (expectedMs !== undefined && (clock || isAnchor(event)) && event.status !== 'uncertain') {
      event.offsetMs = n.startMs - expectedMs
      event.onTime = Math.abs(event.offsetMs) <= Math.min(65, Math.max(30, interval * 0.3))
    }
  }
  for (const gap of excluded) {
    const a = localTime({ ...targets[first], tick: gap.start }, anchors)
    const b = localTime({ ...targets[first], tick: gap.end }, anchors)
    if (a) suppressed.push({ start: a.ms - 40, end: b?.ms ?? a.ms + (gap.end - gap.start) * a.slope })
  }
  const used = [...matched]
  const clock = targets[first].expectedMs !== undefined
  const lo = clock ? 0 : (used[0] ?? 0),
    hi = clock ? notes.length - 1 : (used.at(-1) ?? notes.length - 1)
  const extra = notes.flatMap((n, j) => {
    if (
      j < lo ||
      j > hi ||
      matched.has(j) ||
      suppressed.some((s) => s.start <= n.startMs && n.startMs < s.end)
    )
      return []
    return [{ pass, ms: n.startMs, name: pitchName(n.midi), durationMs: n.durationMs }]
  })
  return {
    events,
    extra,
    pass,
    startMs,
    endMs,
    loopTargets: passage.loopTargets,
    bars: perBar(events, pass),
    beats: beatIntervals(pulsePoints, pass),
    figures: repeatedFigures(events),
    bpm: elapsedTempo(pulsePoints),
    anchors: pulsePoints.length,
    first: pulsePoints[0]?.ms,
    last: pulsePoints.at(-1)?.ms,
  }
}
