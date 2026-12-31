import { check } from '../score'
import type { PlayedNote } from '../transcribe'
import { quarter, type Target } from './timeline'

export function median(values: number[]) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return (sorted[middle] + sorted[sorted.length - 1 - middle]) / 2
}

export function closestPitch(target: Target) {
  return target.technique?.pitches[0] ?? target.midi
}

export function centsOff(t: Target, n: PlayedNote) {
  return 100 * (n.midi - closestPitch(t)) + n.cents
}

export type Anchor = { tick: number; ms: number }
export type Line = { slope: number; offset: number }
export const predict = (fit: Line, tick: number) => fit.offset + fit.slope * tick

// Robust local slope. Estimate beat length from pairs sufficiently far
// apart for detector jitter not to dominate; ignore isolated misalignments.
export function fitLine(points: Anchor[]): Line | undefined {
  if (points.length < 2) return
  const slopes: number[] = []
  const span = points.at(-1)!.tick - points[0].tick
  const stride = Math.max(1, Math.floor(points.length / 36))
  for (let i = 0; i < points.length - 1; i += stride) {
    for (let j = points.length - 1; j > i; j -= stride) {
      const ticks = points[j].tick - points[i].tick
      if (ticks < span * 0.32) break
      const slope = (points[j].ms - points[i].ms) / ticks
      if (slope * quarter >= 160 && slope * quarter <= 2400) slopes.push(slope)
    }
  }
  if (!slopes.length) return
  const slope = median(slopes)
  return { slope, offset: median(points.map((p) => p.ms - p.tick * slope)) }
}

// Sequence alignment, one recorded attack per gesture. Unspecified ranges
// use local alignment to locate a phrase inside a full score. An explicit
// bar selection always keeps the whole target, including missed edge notes.
function match(targets: Target[], notes: PlayedNote[], locate: boolean, guide?: (number | undefined)[]) {
  const n = targets.length,
    m = notes.length,
    width = m + 1
  check(n * width <= 16_000_000, '一次比对的音符过多，请缩短录音范围或指定小节')
  let best = 0,
    endRow = -1,
    endCol = 0
  const trace = new Uint8Array(n * width)
  const row = new Float64Array(width)
  const clock = targets[0].expectedMs !== undefined
  const skip = notes.map((note, i) => {
    const prev = notes[i - 1],
      next = notes[i + 1]
    // Short clusters of alternating octaves often occur in the decay of
    // one sustained string. Downweight them without inventing attacks.
    if (
      note.durationMs <= 130 &&
      [prev, next].some(
        (n) => n && Math.abs(n.midi - note.midi) === 12 && Math.abs(n.startMs - note.startMs) < 180,
      )
    )
      return 0.2
    if (note.durationMs <= 75 || note.clarity < 0.92) return 0.42
    return 0.92
  })
  // Keep local performance rate with each best partial path. The initial
  // estimate is unknown; the GP tempo and the draft grid do not seed it.
  const ticks = new Int32Array(width).fill(-1),
    times = new Float64Array(width),
    rates = new Float64Array(width)
  for (let i = 0; i < n; i++) {
    const t = targets[i]
    const path = t.technique?.pitches
    const low = path ? Math.min(...path) - 0.75 : 0,
      high = path ? Math.max(...path) + 0.75 : 0
    const time = t.expectedMs ?? guide?.[i]
    const spacing = Math.min(
      (targets[i + 1]?.expectedMs ?? Infinity) - (time ?? 0),
      (time ?? 0) - (targets[i - 1]?.expectedMs ?? -Infinity),
    )
    const tolerance = Math.max(65, Math.min(185, spacing * 0.75))
    let diag = row[0],
      tick = ticks[0],
      ms = times[0],
      rate = rates[0]
    if (!locate) row[0] -= 1.2
    for (let j = 1; j <= m; j++) {
      const note = notes[j - 1],
        pos = i * width + j
      const diff = Math.abs(centsOff(t, note))
      const error = time === undefined ? 0 : Math.abs(time - note.startMs)
      let value = diag + (diff <= 55 ? 2.6 : clock ? 0.25 : diff <= 155 ? -0.65 : -1.2)
      if (path && path.length > 1 && diff <= 55) {
        // Prefer a start that can reach the ordered turning points, so a
        // release back to the same pitch cannot replace the original onset.
        for (let k = j, goal = 1; k < Math.min(j + 12, m) && goal < path.length; k++) {
          const after = notes[k],
            before = notes[k - 1]
          const pitch = after.midi + after.cents / 100
          if (pitch < low || pitch > high || after.startMs - before.startMs - before.durationMs > 100) break
          if (Math.abs(pitch - path[goal]) < 0.55) {
            value += 0.75
            goal++
          }
        }
      }
      let nextRate = rate
      if (clock) {
        if (error > tolerance) value = -Infinity
        else value -= (error / tolerance) * 1.3
      } else {
        if (time !== undefined) value -= Math.min(4, error / 120)
        if (tick >= 0) {
          const interval = ((note.startMs - ms) * quarter) / (t.tick - tick)
          if (interval < 145 || interval > 2500) value -= 1.8
          else {
            if (rate) value -= Math.min(2.3, 1.15 * Math.abs(Math.log(interval / rate)))
            nextRate = rate ? rate * 0.68 + interval * 0.32 : interval
          }
        }
      }
      const prev = row[j],
        oldTick = ticks[j],
        oldMs = times[j],
        oldRate = rates[j]
      // Intermediate pitch plateaus of a bend or a slide belong to the
      // gesture. Otherwise its apex may steal the next attack of that pitch.
      const gesture =
        path &&
        ticks[j - 1] === t.tick &&
        note.midi + note.cents / 100 >= low &&
        note.midi + note.cents / 100 <= high &&
        note.startMs - times[j - 1] < ((t.end - t.tick) / quarter) * (rates[j - 1] || 850) &&
        note.startMs - notes[j - 2].startMs - notes[j - 2].durationMs < 100
      const drop = prev - 1.2,
        extra = row[j - 1] - (gesture ? 0.04 : skip[j - 1])
      if (locate && Math.max(value, drop, extra) <= 0) {
        row[j] = rates[j] = 0
        ticks[j] = -1
      } else if (value >= drop && value >= extra) {
        trace[pos] = 1
        row[j] = value
        ticks[j] = t.tick
        times[j] = note.startMs
        rates[j] = nextRate
      } else if (drop >= extra) {
        trace[pos] = 2
        row[j] = drop
      } else {
        trace[pos] = 3
        row[j] = extra
        ticks[j] = ticks[j - 1]
        times[j] = times[j - 1]
        rates[j] = rates[j - 1]
      }
      diag = prev
      tick = oldTick
      ms = oldMs
      rate = oldRate
    }
    if (locate) {
      for (let j = 1; j <= m; j++) {
        if (row[j] > best) {
          best = row[j]
          endRow = i
          endCol = j
        }
      }
    }
  }
  const pairs = new Int32Array(n).fill(-1)
  let j = locate ? endCol : row.indexOf(row.reduce((a, b) => Math.max(a, b)))
  for (let i = locate ? endRow : n - 1; i >= 0 && j > 0;) {
    const choice = trace[i * width + j]
    if (!choice) break
    if (choice === 1) pairs[i--] = --j
    else if (choice === 2) i--
    else j--
  }
  return pairs
}

export function align(targets: Target[], notes: PlayedNote[], locate: boolean) {
  let pairs = match(targets, notes, locate)
  function anchors() {
    return targets.flatMap((t, i) => {
      const note = notes[pairs[i]]
      return note && Math.abs(centsOff(t, note)) <= 55 ? [{ tick: t.tick, ms: note.startMs }] : []
    })
  }
  if (targets[0].expectedMs === undefined) {
    // A second pass uses local timing consensus to avoid slipping by a note
    // on repeating riffs when a weak pull-off was not transcribed.
    const initial = anchors()
    if (initial.length >= 4) {
      const guide = targets.map((t) => {
        const local = nearby(initial, t.tick)
        if (local.length < 3) return
        const fit = fitLine(local)
        return fit ? predict(fit, t.tick) : undefined
      })
      pairs = match(targets, notes, locate, guide)
    }
  }
  return { pairs, anchors: anchors() }
}

export function nearby(points: Anchor[], tick: number) {
  let lo = 0,
    hi = points.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (points[mid].tick < tick) lo = mid + 1
    else hi = mid
  }
  return points.slice(Math.max(0, lo - 16), lo + 17).filter((p) => Math.abs(p.tick - tick) <= quarter * 3)
}
