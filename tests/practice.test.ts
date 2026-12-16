import assert from 'node:assert/strict'
import test from 'node:test'
import { midi } from '@coderline/alphatab'
import { fixture } from './fixture'
import { quiet } from '../src/guitar'
import { firstStep, practiceSteps, StrikeGate } from '../src/practice'
import { FollowJudge, type Mark } from '../src/follow'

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

test('running playback scores the first stable attack, not a held note or an isolated sample', () => {
  const steps = practiceSteps(lookup(String.raw`\title "grade" . :4 0.5 0.5 2.5 3.5`), 0)
  const marks: Mark[] = []
  const judge = new FollowJudge(steps, (m) => marks.push(m))
  judge.position(0, 2)
  for (const tick of [40, 120, 1050, 1130]) {
    judge.position(tick, 2)
    judge.read(tone(45), tick, 2)
  }
  judge.position(2040, 2)
  judge.read(tone(47), 2040, 2)
  judge.read(tone(49), 2120, 2)
  judge.read(tone(49), 2200, 2)
  judge.position(3050, 2)
  judge.read(tone(48, -35), 3050, 2)
  judge.read(tone(48, -35), 3130, 2)
  judge.finish()
  assert.deepEqual(
    marks.map((m) => [m.result, m.heard?.midi]),
    [
      ['correct', 45],
      ['missed', undefined],
      ['wrong', 49],
      ['wrong', 48],
    ],
  )
})

test('first reading anchors fast notes across a beat change, seeks skip unplayed notes', () => {
  const steps = practiceSteps(lookup(String.raw`\title "fast" . :16 0.5 2.5 3.5 5.5`), 0)
  const marks: Mark[] = []
  const judge = new FollowJudge(steps, (m) => marks.push(m))
  judge.position(0, 2)
  judge.read(tone(45), 156, 2)
  judge.position(246, 2)
  judge.read(tone(45), 246, 2)
  judge.seek()
  judge.position(760, 2)
  judge.read(tone(50), 765, 2)
  judge.read(tone(50), 845, 2)
  judge.finish()
  assert.deepEqual(
    marks.map((m) => [m.step.tick, m.result]),
    [
      [0, 'correct'],
      [720, 'correct'],
    ],
  )
})

test('a ringing last note does not count again after a loop restart', () => {
  const steps = practiceSteps(lookup(String.raw`\title "loop" . :1 0.5`), 0)
  const marks: Mark[] = []
  const judge = new FollowJudge(steps, (m) => marks.push(m))
  for (let i = 0; i < 2; i++) {
    judge.position(0, 1)
    judge.read(tone(45), 10, 1)
    judge.read(tone(45), 50, 1)
    judge.finish()
  }
  assert.deepEqual(
    marks.map((m) => m.result),
    ['correct', 'missed'],
  )
})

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

function gesture(effects: string, pitches: (number | null)[]) {
  const cache = lookup('\\title "test" . :2 ' + effects)
  const steps = practiceSteps(cache, 0)
  assert.equal(steps.length, 1)
  const marks: Mark[] = []
  const judge = new FollowJudge(steps, (m) => marks.push(m))
  judge.position(0, 2)
  pitches.forEach((p, i) => {
    const tick = 50 + i * 80
    judge.position(tick, 2)
    judge.read(p === null ? quiet : tone(Math.round(p), Math.round((p - Math.round(p)) * 100)), tick, 2)
  })
  judge.finish()
  assert.equal(marks.length, 1)
  return marks[0]
}

test('GP bends check quarter-tone units and require the written peak followed by release', () => {
  const bend = '12.3{b (0 4 0)}'
  const hit = gesture(bend, [67, 67, 67.6, 68, 68.9, 68, 67, 67])
  assert.deepEqual(hit.step.technique?.pitches, [67, 69, 67])
  assert.equal(hit.result, 'correct')
  assert.equal(gesture(bend, [67, 67, 67, 67]).result, 'wrong')
  assert.equal(gesture(bend, [67, 68, 68, 67, 67]).result, 'wrong')
  assert.match(gesture(bend, [67, 69, 69, 69, null, null, null, null]).reason!, /下降到 G4/)
  assert.match(gesture(bend, [67, 69, 70, 70, 69, 67, 67]).reason!, /偏高/)
  assert.equal(gesture(bend, [null, null]).result, 'missed')
  assert.equal(gesture('12.3{b (0 2)}', [67, 67.4, 68, 68]).result, 'correct')
  assert.equal(gesture('12.3{b (0 1)}', [67, 67.5, 67.5]).result, 'correct')
  assert.equal(gesture('12.3{b (4 0)}', [69, 69, 68, 67, 67]).result, 'correct')
  assert.equal(gesture('12.3{b (4 0)}', [67, 67, 67]).result, 'wrong')
  assert.equal(gesture('12.3{b (4 4)}', [69, 69]).result, 'correct')
})

test('one mark per slide, including intermediate frets, an unpicked landing and open-ended slides', () => {
  const slide = gesture('10.2{sl} 15.2', [69, 69, 70, 70, 72, 73, 74, 74])
  assert.equal(slide.result, 'correct')
  assert.equal(slide.step.technique?.landing?.fret, 15)
  assert.equal(gesture('10.2{sl} 15.2', [74, 74, 74]).result, 'wrong')
  assert.equal(gesture('10.2{sl} 15.2', [69, 70, 71, 73, 73]).result, 'wrong')
  assert.equal(gesture('15.2{ss} 10.2', [74, 73, 71, 69, 69]).result, 'correct')
  assert.equal(gesture('10.2{sib}', [67, 68, 69, 69]).result, 'correct')
  assert.equal(gesture('10.2{sia}', [67, 68, 69, 69]).result, 'wrong')
  assert.equal(gesture('10.2{sod}', [69, 68, 67]).result, 'correct')
  assert.equal(gesture('10.2{sou}', [69, 68, 67]).result, 'wrong')
  assert.equal(gesture('10.2{sl} 15.2', [69, 69, null, null, null, null, 74, 74]).result, 'wrong')
})

test('a slide across a barline requires the complete gesture in range, with no extra target at landing', () => {
  const cache = lookup(String.raw`\title "edge" . :1 10.2{sl} | 15.2 | 17.2`)
  const steps = practiceSteps(cache, 0)
  assert.deepEqual(
    steps.map((s) => [s.tick, s.end]),
    [
      [0, 7680],
      [7680, 11520],
    ],
  )
  cache.playbackRange = { startTick: 0, endTick: 3839 }
  assert.equal(practiceSteps(cache, 0).length, 0)
  cache.playbackRange = { startTick: 3840, endTick: 7679 }
  assert.equal(practiceSteps(cache, 0).length, 0)
})
