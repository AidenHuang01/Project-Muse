import type { PracticePlayer } from './WaitPractice'
import type { RecordedLoop, TakeSettings } from './takes'
import { synth } from '@coderline/alphatab'

export type InputSource = { stream: MediaStream; ctx: AudioContext }
const installed = new WeakSet<AudioContext>()

export function wavHeader(rate: number, samples: number) {
  const header = new ArrayBuffer(44)
  const view = new DataView(header)
  const text = (at: number, s: string) =>
    new Uint8Array(header, at, s.length).set(new TextEncoder().encode(s))
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples * 2, true)
  return header
}

export function takeSettings(bpm: number, player?: PracticePlayer): TakeSettings {
  const settings: TakeSettings = { bpm, tuning: [64, 59, 55, 50, 45, 40] }
  const track = player?.api.score?.tracks[player.track]
  if (player && track) {
    const staff = track.staves[0]
    const sounding = staff.tuning.map((n) => n + staff.capo - staff.transpositionPitch)
    if (sounding.length >= 4 && sounding.length <= 8 && sounding.every((n) => n >= 12 && n <= 99))
      settings.tuning = sounding
    settings.reference = {
      ...player.source,
      title: player.api.score!.title,
      track: track.index,
      trackName: track.name,
      speed: player.api.playbackSpeed,
      startTick: player.tick,
      positions: [],
    }
  }
  return settings
}

export async function capture(
  { ctx, stream }: InputSource,
  player: PracticePlayer | undefined,
  settings: TakeSettings,
  progress: (seconds: number) => void,
  complete: (wav: Blob) => void,
) {
  await ctx.resume()
  if (!installed.has(ctx)) {
    await ctx.audioWorklet.addModule('/guitar-capture.js')
    installed.add(ctx)
  }
  const track = stream.getAudioTracks()[0]
  if (ctx.state !== 'running' || track.readyState !== 'live') throw Error('输入已断开')
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'guitar-capture', {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
  })
  const start = ctx.currentTime
  const rate = ctx.sampleRate
  const limit = Math.min(600 * rate, 30 * 1024 * 1024)
  const blocks: ArrayBuffer[] = []
  const positions = settings.reference?.positions
  let lastRange: RecordedLoop | null | undefined
  function position(tick: number, playing: boolean, seek = false) {
    if (!positions || positions.length >= 12000) return
    const ms = Math.round(1000 * (ctx.currentTime - start))
    const last = positions.at(-1)
    // Store range changes, not the same boundaries for thousands of ticks.
    const range = player?.api.playbackRange
    const changed =
      !last || range?.startTick !== lastRange?.startTick || range?.endTick !== lastRange?.endTick
    if (last && !changed && !seek && last.playing === playing && tick >= last.tick && ms - last.ms < 100)
      return
    if (changed) lastRange = range ? { startTick: range.startTick, endTick: range.endTick } : null
    positions.push({ ms, tick, playing, seek: seek || undefined, loop: changed ? lastRange : undefined })
  }
  if (player) position(player.api.tickPosition, player.api.playerState === synth.PlayerState.Playing)
  const off = player?.api.playerPositionChanged.on((e) => {
    position(e.currentTick, player.api.playerState === synth.PlayerState.Playing, e.isSeek)
  })
  const offState = player?.api.playerStateChanged.on((e) => {
    // The first playing position is the audible clock. Do not count player
    // startup or a count-in as elapsed notes.
    if (e.state !== synth.PlayerState.Playing) position(player.api.tickPosition, false)
  })
  let count = 0,
    done = false
  let timeout: number | undefined
  function finish() {
    if (done) return
    done = true
    window.clearTimeout(timeout)
    off?.()
    offState?.()
    track.removeEventListener('ended', finish)
    node.port.close()
    node.disconnect()
    source.disconnect()
    complete(new Blob([wavHeader(rate, count), ...blocks], { type: 'audio/wav' }))
  }
  node.port.onmessage = ({ data }: { data: Int16Array<ArrayBuffer> | null }) => {
    if (!data || done) return finish()
    const chunk = data.length + count > limit ? data.slice(0, limit - count) : data
    count += chunk.length
    blocks.push(chunk.buffer)
    progress(count / rate)
    if (count >= limit) finish()
  }
  node.onprocessorerror = finish
  track.addEventListener('ended', finish)
  source.connect(node)
  return () => {
    if (done) return
    node.port.postMessage('stop')
    timeout = window.setTimeout(finish, 500)
  }
}
