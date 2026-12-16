import { classify, type Reading } from './guitar'
import type { API } from './player'
import type { model } from '@coderline/alphatab'
import type { Technique } from './technique'

export type Step = { tick: number; end: number; note: model.Note; technique?: Technique }

// The tick cache expands repeats and splits beats wherever *any* track changes.
// Only add attacks on the selected track, never a continuation of a split beat.
export function practiceSteps(cache: NonNullable<API['tickCache']>, track: number) {
  const steps: Step[] = []
  let slide: Step | undefined
  const range = cache.playbackRange
  for (const bar of cache.masterBars) {
    if (range && (bar.end <= range.startTick || bar.start > range.endTick)) continue
    for (let beat = bar.firstBeat; beat; beat = beat.nextBeat) {
      const tick = bar.start + beat.start
      if (range && (tick < range.startTick || tick > range.endTick)) continue
      const items = beat.highlightedBeats.filter((b) => b.beat.voice.bar.staff.track.index === track)
      const notes = items.flatMap((b) => b.beat.notes)
      const target = classify(notes)
      if (typeof target === 'string') continue
      const note = notes[0]
      const attack = items.some((item) => item.beat === note.beat && item.playbackStart === beat.start)
      if (!attack || !note.isStringed || !note.isVisible || note.realValue < 32 || note.realValue > 103)
        continue
      const end = tick + note.beat.playbackDuration
      if (note.slideOrigin) {
        // A linked slide counts once, and only if both ends are playable
        // single notes inside this occurrence of the selected range.
        if (slide && slide.technique?.landing === note && slide.end === tick && typeof target === 'number')
          steps.push({ ...slide, end })
        slide = undefined
        continue
      }
      const technique = typeof target === 'number' ? undefined : target
      if (technique?.pitches.some((p) => p < 32 || p > 103)) continue
      const step = { tick, end, note, technique }
      if (technique?.landing) slide = step
      else steps.push(step)
    }
  }
  return steps
}

export function firstStep(steps: Step[], tick: number) {
  const index = steps.findIndex((step) => step.tick >= tick || step.end > tick)
  return index < 0 ? 0 : index
}

// Two consecutive 40 ms readings reject short transients. A sustained note
// cannot advance two identical targets without a release or a fresh attack.
export class StrikeGate {
  private locked: number | undefined
  private low: number
  private different = 0
  private candidate: number | undefined
  constructor(initial: Reading) {
    this.locked = initial.pitch?.midi
    this.low = initial.db
  }

  waitingForAttack(midi: number) {
    return this.locked === midi
  }

  accept({ db, pitch }: Reading, target?: number) {
    if (this.locked !== undefined) {
      this.low = Math.min(this.low, db)
      this.different = pitch && pitch.midi !== this.locked ? this.different + 1 : 0
      if (db < -60 || db >= this.low + 7 || this.different >= 2) this.locked = undefined
    }
    if (
      !pitch ||
      this.locked === pitch.midi ||
      (target !== undefined && (pitch.midi !== target || Math.abs(pitch.cents) > 30))
    ) {
      this.candidate = undefined
      return false
    }
    if (this.candidate !== pitch.midi) {
      this.candidate = pitch.midi
      return false
    }
    this.candidate = undefined
    this.different = 0
    this.low = db
    this.locked = pitch.midi
    return true
  }
}
