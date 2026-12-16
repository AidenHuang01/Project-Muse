import test from 'node:test'
import assert from 'node:assert/strict'
import { createMeter, noteLabel, feedback, thrInput } from '../src/guitar'

test('detect standard open strings and small tuning offsets at interface sample rates', () => {
  for (const rate of [44100, 48000, 96000]) {
    const meter = createMeter(rate)
    for (const midi of [40, 45, 50, 55, 59, 64, 69]) {
      for (const offset of [-21, 0, 18]) {
        const hz = 440 * 2 ** ((midi - 69 + offset / 100) / 12)
        for (let i = 0; i < meter.samples.length; i++) {
          const phase = (i * 2 * Math.PI * hz) / rate
          meter.samples[i] = 0.15 * Math.sin(phase) + 0.035 * Math.sin(phase * 2)
        }
        const { pitch } = meter.read()
        assert.equal(pitch?.midi, midi)
        assert(Math.abs(pitch.cents - offset) < 2)
        assert.equal(feedback(midi, pitch), offset === 0 ? '音准吻合' : offset > 0 ? '偏高' : '偏低')
      }
    }
  }
  assert.equal(noteLabel(40), 'E2')
  assert.equal(noteLabel(64), 'E4')
})

test('silence, low-level hum and noise have no stable pitch. Do not grade chords or rests', () => {
  const m = createMeter(48000)
  assert.deepEqual(m.read(), { db: -90, pitch: null })
  for (let i = 0; i < m.samples.length; i++)
    m.samples[i] = 0.0004 * Math.sin((i * 2 * Math.PI * 100) / 48000)
  assert.equal(m.read().pitch, null)
  let seed = 93
  for (let i = 0; i < m.samples.length; i++) {
    seed = (seed * 16807) % 2147483647
    m.samples[i] = seed / 2147483647 - 0.5
  }
  assert.equal(m.read().pitch, null)
  const a = { midi: 45, cents: 0, hz: 110 }
  assert.equal(feedback(57, a), '低 12 个半音')
  assert.equal(feedback(45, { ...a, cents: 50 }), '偏高')
  assert.equal(feedback(45, { ...a, cents: -50 }), '偏低')
  assert.equal(feedback('和弦', a), '和弦 · 仅测音')
  assert.equal(feedback('休止', a), '休止 · 仅测音')
  assert.equal(feedback(45, null), '等待拨弦')
})

test('select the physical THR input only, skip default devices, speakers and unrelated microphones', () => {
  const list = [
    { kind: 'audioinput', deviceId: 'y', label: 'Microphone (Yeti Classic)' },
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Yamaha THR10II' },
    { kind: 'audiooutput', deviceId: 'o', label: 'Speakers (Yamaha THR10II)' },
    { kind: 'audioinput', deviceId: 'thr', label: 'Digital Audio Interface (Yamaha THR10II) (0499:7181)' },
  ] as MediaDeviceInfo[]
  assert.equal(thrInput(list)?.deviceId, 'thr')
  assert.equal(thrInput(list.slice(0, 3)), undefined)
})
