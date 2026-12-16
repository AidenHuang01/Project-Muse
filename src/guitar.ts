import { PitchDetector } from 'pitchy'
import type { API } from './player'
import type { model } from '@coderline/alphatab'
import { techniqueFor, describe, pitchName } from './technique'

export const noteLabel = pitchName

export type Reading = { db: number; pitch: { midi: number; cents: number; hz: number } | null }
export const quiet: Reading = { db: -90, pitch: null }

// Keep at least three cycles of low E even on high sample-rate interfaces.
export function createMeter(rate: number) {
  const size = rate <= 48000 ? 2048 : rate <= 96000 ? 4096 : 8192
  const samples = new Float32Array(size)
  const detector = PitchDetector.forFloat32Array(size)
  detector.minVolumeDecibels = -60
  return {
    samples,
    read(): Reading {
      let peak = 0
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
      const db = Math.max(-90, 20 * Math.log10(peak))
      if (db < -60) return { db, pitch: null }
      const [hz, clarity] = detector.findPitch(samples, rate)
      if (!(clarity >= 0.88 && hz >= 48 && hz <= 1600)) return { db, pitch: null }
      const value = 69 + 12 * Math.log2(hz / 440)
      const midi = Math.round(value)
      return { db, pitch: { midi, hz, cents: Math.round(100 * (value - midi)) } }
    },
  }
}

// Use the same repeat-aware tick lookup as the alphaTab playback cursor.
export function targetAt(api: API | undefined, track: number, tick: number) {
  const cache = api?.tickCache
  if (!cache || !api.score?.tracks[track]) return null
  if (api.score.tracks[track].staves[0]?.isPercussion) return '打击乐'
  const hit = cache.findBeat(new Set([track]), tick)
  if (!hit || tick < hit.start || tick >= hit.end) return null
  const notes = hit.beatLookup.highlightedBeats.flatMap(({ beat }) =>
    beat.voice.bar.staff.track.index === track ? beat.notes : [],
  )
  const target = classify(notes)
  if (typeof target === 'number' && notes[0].slideOrigin) return '滑弦落点 ' + noteLabel(target)
  return target
}

export function classify(notes: model.Note[]) {
  if (!notes.length) return '休止'
  if (notes.length > 1) return '和弦'
  const n = notes[0]
  if (n.isTieDestination && !n.bendType) return '延音'
  if (n.isDead || n.beat.whammyBarType || n.harmonicType) return '特殊奏法'
  if (n.bendType || n.slideOutType || n.slideInType) return techniqueFor(n) ?? '特殊奏法'
  return n.realValue
}

export function feedback(target: ReturnType<typeof targetAt>, note: Reading['pitch']) {
  if (target && typeof target === 'object') return describe(target)
  if (typeof target === 'string' && target.startsWith('滑弦落点')) return target
  if (typeof target !== 'number') return target ? target + ' · 仅测音' : '单音测音'
  if (!note) return '等待拨弦'
  const diff = (note.midi - target) * 100 + note.cents
  if (Math.abs(diff) <= 15) return '音准吻合'
  if (note.midi === target) return diff > 0 ? '偏高' : '偏低'
  return (diff > 0 ? '高 ' : '低 ') + Math.abs(note.midi - target) + ' 个半音'
}

export function thrInput(list: MediaDeviceInfo[]) {
  return list.find(
    (d) =>
      d.kind === 'audioinput' &&
      !['default', 'communications'].includes(d.deviceId) &&
      /\bTHR(?:\d+|[- ]?II)/i.test(d.label),
  )
}

export const rawAudio: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 2 },
}
export function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop()
}

// A terminal analyser is intentional. Never route the guitar to the speakers.
export function monitor(stream: MediaStream, ctx: AudioContext, onReading: (reading: Reading) => void) {
  const source = ctx.createMediaStreamSource(stream)
  const meter = createMeter(ctx.sampleRate)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = meter.samples.length
  source.connect(analyser)
  const timer = window.setInterval(() => {
    if (ctx.state !== 'running' || stream.getAudioTracks()[0]?.muted) {
      onReading(quiet)
      return
    }
    analyser.getFloatTimeDomainData(meter.samples)
    onReading(meter.read())
  }, 40)
  return () => {
    window.clearInterval(timer)
    source.disconnect()
    analyser.disconnect()
  }
}
