import assert from 'node:assert/strict'
import test from 'node:test'
import { midi } from '@coderline/alphatab'
import { fixture } from './fixture'
import { quiet } from '../src/guitar'
import { firstStep, practiceSteps, StrikeGate } from '../src/practice'

function lookup(tex: string) {
  const generator = new midi.MidiFileGenerator(
    fixture(tex),
    null,
    new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()),
  )
  generator.generate()
  return generator.tickLookup
}

test('practice follows GP repeats, ignores ties and respects the selected occurrence', () => {
  const cache = lookup(String.raw`\title "riff" . \ro :4 0.5 0.5 -.5 2.5 | \rc 2 :1 3.5`)
  const steps = practiceSteps(cache, 0)
  assert.deepEqual(
    steps.map((s) => s.tick),
    [0, 960, 2880, 3840, 7680, 8640, 10560, 11520],
  )
  assert.equal(firstStep(steps, 1200), 1)
  assert.equal(firstStep(steps, 1920), 2)
  cache.playbackRange = { startTick: 7680, endTick: 11519 }
  assert.deepEqual(
    practiceSteps(cache, 0).map((s) => s.tick),
    [7680, 8640, 10560],
  )
})

test('a sustained note does not create new targets when another track changes', () => {
  const cache = lookup(
    String.raw`\title "riff" . \track "one" :1 0.5 | :1 2.5 \track "two" :4 0.5 0.5 2.5 2.5 | :2 0.5 0.5`,
  )
  assert.deepEqual(
    practiceSteps(cache, 0).map((s) => s.tick),
    [0, 3840],
  )
  assert.equal(practiceSteps(cache, 1).length, 6)
})

test('skip rests, chords and harmonics without changing the score', () => {
  const cache = lookup(String.raw`\title "skip" . :4 r (0.5 2.4) 12.5{nh} 2.5`)
  assert.deepEqual(
    practiceSteps(cache, 0).map((s) => s.note.realValue),
    [47],
  )
  cache.playbackRange = { startTick: 0, endTick: 2879 }
  assert.deepEqual(practiceSteps(cache, 0), [])
})

function tone(midi: number, cents = 0, db = -20) {
  return { db, pitch: { midi, cents, hz: 440 * 2 ** ((midi - 69 + cents / 100) / 12) } }
}

test('only stable, in-tune notes advance, including legato changes without silence', () => {
  const gate = new StrikeGate(quiet)
  for (const r of [tone(45), tone(57), tone(45), tone(45, 31), tone(45, -31), tone(45, 30)]) {
    assert.equal(gate.accept(r, 45), false)
  }
  assert.equal(gate.accept(tone(45, -20), 45), true)
  assert.equal(gate.accept(tone(47), 47), false)
  assert.equal(gate.accept(tone(47), 47), true)
})

test('a held note cannot auto-repeat, even on entry or after a single detection glitch', () => {
  const gate = new StrikeGate(tone(45))
  for (const r of [
    tone(45),
    tone(45),
    tone(57),
    tone(45),
    tone(45),
    { db: -21, pitch: null },
    tone(45),
    tone(45),
  ]) {
    assert.equal(gate.accept(r, 45), false)
  }
  assert.equal(gate.accept(quiet, 45), false)
  assert.equal(gate.accept(tone(45), 45), false)
  assert.equal(gate.accept(tone(45), 45), true)
  assert.equal(gate.accept(tone(45, 0, -32), 45), false)
  assert.equal(gate.accept(tone(45), 45), false)
  assert.equal(gate.accept(tone(45), 45), true)
})
