import { model } from '@coderline/alphatab'
import type { Reading } from './guitar'

export type Technique = {
  kind: 'slide' | 'bend'
  name: string
  pitches: number[]
  // An open slide only specifies which side of the written pitch to use.
  openStart?: number
  openEnd?: number
  landing?: model.Note
}

export function techniqueFor(n: model.Note): Technique | undefined {
  const base = n.realValue
  if (n.bendType && n.bendPoints?.length && !n.slideInType && !n.slideOutType) {
    // GP bend values are quarter-tones. Keep the turning points in order,
    // not every control point along a ramp or the repeated points of a hold.
    const pitches: number[] = []
    for (const point of n.bendPoints) {
      const pitch = base + point.value / 2
      const prev = pitches.at(-1)
      if (prev === pitch) continue
      if (
        prev !== undefined &&
        pitches.length >= 2 &&
        (pitch - prev) * (prev - pitches[pitches.length - 2]) > 0
      )
        pitches.pop()
      pitches.push(pitch)
    }
    const up = pitches[0] > base
    const down = pitches.some((p, i) => i > 0 && p < pitches[i - 1])
    const name = up ? (down ? '预推回落' : '预推弦') : down ? '推弦回落' : '推弦'
    return { kind: 'bend', name, pitches }
  }
  if (n.bendType || (n.slideInType && n.slideOutType)) return
  if (n.slideInType) {
    const openStart = n.slideInType === model.SlideInType.IntoFromBelow ? -1 : 1
    return { kind: 'slide', name: openStart < 0 ? '上滑入' : '下滑入', pitches: [base], openStart }
  }
  switch (n.slideOutType) {
    case model.SlideOutType.OutUp:
    case model.SlideOutType.OutDown: {
      const openEnd = n.slideOutType === model.SlideOutType.OutUp ? 1 : -1
      return { kind: 'slide', name: openEnd > 0 ? '上滑出' : '下滑出', pitches: [base], openEnd }
    }
    case model.SlideOutType.Legato:
    case model.SlideOutType.Shift: {
      const landing = n.slideTarget
      if (!landing || landing.string !== n.string || landing.realValue === base) return
      return {
        kind: 'slide',
        name: n.slideOutType === model.SlideOutType.Legato ? '连滑' : '换把滑弦',
        pitches: [base, landing.realValue],
        landing,
      }
    }
  }
}

export function pitchName(midi: number) {
  const key = Math.floor(midi)
  return (
    'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[key % 12] +
    (Math.floor(key / 12) - 1) +
    (midi === key ? '' : '+50¢')
  )
}

export function describe(t: Technique) {
  return t.name + ' ' + t.pitches.map(pitchName).join(' → ')
}

type Pitch = NonNullable<Reading['pitch']>
const value = (p: Pitch) => p.midi + p.cents / 100

// A slide or bend is one gesture. Passing pitches never create new attacks.
// This checks pitch landmarks, not the physical way they were produced.
export class Motion {
  private index = 0
  private stable = 0
  private silence = 0
  private nearest: Pitch | null = null
  private samples = 0
  private interrupted = false
  private overshoot = 0
  private readonly path: number[]
  constructor(readonly technique: Technique) {
    const { pitches, openStart, openEnd } = technique
    this.path = [...pitches]
    if (openStart) this.path.unshift(pitches[0] + openStart)
    if (openEnd) this.path.push(pitches[0] + openEnd)
  }

  get prompt() {
    if (this.interrupted) return '请重新起音'
    if (this.overshoot >= 2) return '推弦偏高，请止音重试'
    return this.goal
  }

  private get goal() {
    if (this.index === 0)
      return this.technique.openStart ? '从指定方向滑入' : '起音 ' + pitchName(this.path[0])
    if (this.technique.openEnd) return '沿指定方向滑出'
    return (
      (this.path[this.index] < this.path[this.index - 1] ? '下降到 ' : '上行到 ') +
      pitchName(this.path[this.index])
    )
  }

  read({ pitch }: Reading) {
    if (!pitch) {
      this.stable = 0
      if (++this.silence >= 4 && this.samples) this.interrupted = true
      return false
    }
    if (this.interrupted) {
      this.interrupted = false
      this.index = this.samples = this.overshoot = 0
      this.nearest = null
    }
    this.samples++
    this.silence = 0
    const diff = value(pitch) - this.path[this.index]
    const last = this.index === this.path.length - 1
    const side = (this.index === 0 && this.technique.openStart) || (last && this.technique.openEnd)
    // Don't count a bend that crossed the peak on its way to a higher
    // pitch and then passed back through the target during release.
    if (this.index > 0 && this.technique.kind === 'bend' && value(pitch) > Math.max(...this.path) + 0.45) {
      this.overshoot++
      this.stable = 0
      if (this.overshoot >= 2) this.nearest = pitch
      return false
    }
    if (this.overshoot >= 2) return false
    this.overshoot = 0
    const match = side
      ? (value(pitch) - this.technique.pitches[0]) * side >= 0.7
      : Math.abs(diff) <= (this.path.some((n) => !Number.isInteger(n)) ? 0.22 : 0.35)
    if (!this.nearest || Math.abs(diff) < Math.abs(value(this.nearest) - this.path[this.index]))
      this.nearest = pitch
    if (!match) {
      this.stable = 0
      return false
    }
    if (last) return ++this.stable >= 2
    this.index++
    this.nearest = pitch
    return false
  }

  failure() {
    const heard = this.samples >= 2 ? this.nearest : null
    if (this.overshoot >= 2) return { heard, reason: '推弦偏高' }
    if (
      heard &&
      this.index > 0 &&
      this.technique.kind === 'bend' &&
      this.path[this.index] > this.path[this.index - 1] &&
      value(heard) < this.path[this.index] - 0.35
    )
      return { heard, reason: '推弦不足 · 目标 ' + pitchName(this.path[this.index]) }
    return { heard, reason: !heard ? '未检出完整动作' : '未完成 · ' + this.goal }
  }
}
