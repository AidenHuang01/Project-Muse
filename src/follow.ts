import { quiet, type Reading } from './guitar'
import { StrikeGate, type Step } from './practice'
import { Motion } from './technique'

export type Mark = {
  step: Step
  result: 'correct' | 'wrong' | 'missed'
  heard: Reading['pitch']
  reason?: string
}

// Keep the transport authoritative. A confirmed attack belongs to its first
// sample, even when the second sample arrives after the next beat starts.
export class FollowJudge {
  private gate = new StrikeGate(quiet)
  private previousTick = 0
  private index = -1
  private motion?: Motion

  constructor(
    private steps: Step[],
    private publish: (mark: Mark) => void,
  ) {}

  seek(preserveSustain = false) {
    if (!preserveSustain) this.gate = new StrikeGate(quiet)
    this.index = -1
    this.motion = undefined
  }

  position(tick: number, ticksPerMs: number) {
    if (this.index === -1) {
      this.index = this.steps.findIndex((s) => s.end > tick || s.tick >= tick - 80 * ticksPerMs)
      if (this.index < 0) this.index = this.steps.length
      this.previousTick = tick
    }
    // Wait for the detector's analysis window and second reading before
    // calling a note missing. Never mark an interval skipped via seek.
    this.closeThrough(tick - 100 * ticksPerMs)
  }

  private closeThrough(tick: number) {
    if (this.index < 0) return
    while (this.index < this.steps.length && this.steps[this.index].end <= tick) {
      this.miss()
    }
  }

  private miss() {
    const step = this.steps[this.index++]
    const failure = this.motion?.failure()
    this.motion = undefined
    if (failure) this.publish({ step, result: failure.heard ? 'wrong' : 'missed', ...failure })
    else this.publish({ step, result: 'missed', heard: null })
  }

  finish() {
    this.closeThrough(Infinity)
    this.seek(true)
  }

  read(reading: Reading, tick: number, ticksPerMs: number) {
    if (this.index < 0) return
    const onset = this.previousTick
    this.previousTick = tick
    const attack = this.gate.accept(reading)
    for (let i = this.index; i < this.steps.length; i++) {
      const step = this.steps[i]
      const next = this.steps[i + 1]
      if (step.technique) {
        // Keep sampling the gesture through the written duration. No new
        // attack is required at the apex, release or destination fret.
        if (tick < step.tick) return
        if (tick >= step.end) continue
        while (this.index < i) this.miss()
        this.motion ??= new Motion(step.technique)
        if (this.motion.read(reading)) {
          this.publish({ step, result: 'correct', heard: reading.pitch })
          this.index++
          this.motion = undefined
          this.gate = new StrikeGate(reading)
        }
        return
      }
      if (!attack || !reading.pitch) {
        if (tick >= step.end) continue
        return
      }
      // Shift the beat boundary slightly earlier, capped for fast runs.
      const early = Math.min(50 * ticksPerMs, (step.end - step.tick) * 0.3)
      if (onset < step.tick - early) return
      if (next && onset >= next.tick - Math.min(50 * ticksPerMs, (next.end - next.tick) * 0.3)) continue
      if (onset >= step.end) continue
      // Close earlier notes first so the live summary never moves backwards.
      while (this.index < i) this.miss()
      const heard = reading.pitch
      const correct = heard.midi === step.note.realValue && Math.abs(heard.cents) <= 30
      this.publish({ step, result: correct ? 'correct' : 'wrong', heard })
      this.index++
      return
    }
  }
}
