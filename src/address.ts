import type { model } from '@coderline/alphatab'

export type Selection = {
  track: number
  staff: number
  bar: number
  voice: number
  beat: number
  note: number
}
export function address(b: model.Beat, n = 0): Selection {
  const { voice: v } = b,
    { bar } = v
  return {
    track: bar.staff.track.index,
    staff: bar.staff.index,
    bar: bar.index + 1,
    voice: v.index,
    beat: b.index,
    note: n,
  }
}
export function noteAt(score: model.Score, s: Selection) {
  return score.tracks[s.track]?.staves[s.staff]?.bars[s.bar - 1]?.voices[s.voice]?.beats[s.beat]?.notes[
    s.note
  ]
}
