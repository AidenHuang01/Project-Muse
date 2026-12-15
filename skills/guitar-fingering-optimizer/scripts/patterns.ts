import { type Beat, type Address, type Range, type Score, where, scope, find } from './score'
import type { Fingering } from './hand'

export type Pattern = {
  kind: 'strum' | 'riff'
  starts: Address[]
  length: number
  status: 'shared' | 'kept' | 'conflict'
}

export const gripKey = (notes: Fingering[]) =>
  notes
    .map((n) => n.string + '.' + n.fret)
    .sort()
    .join('/')
const pitches = (b: Beat) =>
  b.notes
    .map((n) => n.realValue)
    .sort((x, y) => x - y)
    .join(',')
type Event = { beat: Beat; inside: boolean }

function gap(a: Beat, b: Beat) {
  return b.absolutePlaybackStart - a.absolutePlaybackStart - a.playbackDuration
}

// Strums span bar lines. Examine the neighbouring events outside the selection
// too, so a range boundary cannot introduce a mid-strum change.
export function strums(frames: Event[]) {
  const groups: number[][] = []
  const voices = new Map<number, number[]>()
  for (const [i, { beat: b }] of frames.entries()) {
    const v = b.voice.index
    if (b.notes.every((n) => n.isDead)) continue
    if (b.notes.length < 2) {
      voices.delete(v)
      continue
    }
    const current = voices.get(v)
    if (current) {
      const last = frames[current.at(-1)!].beat
      if (gap(last, b) < 960 && pitches(b) === pitches(last)) {
        current.push(i)
        if (current.length === 2) groups.push(current)
        continue
      }
    }
    voices.set(v, [i])
  }
  return groups.filter(
    (g) =>
      g.some((i) => frames[i].inside) &&
      g.filter((i) => !frames[i].beat.notes.every((n) => n.isTieDestination)).length >= 2,
  )
}

// Match complete measures before shorter fragments. Two distinct melodies can
// share a few middle notes without using the same fingering there.
export function riffBlocks(frames: Event[], excluded: Set<number>) {
  const tones = frames.map(({ beat }) => pitches(beat))
  const keys = frames.map(({ beat: b, inside }, i) => {
    if (!inside || excluded.has(i) || b.graceType || b.notes.every((n) => n.isTieDestination || n.isDead))
      return ''
    return [tones[i], b.playbackDuration, b.duration, b.dots, b.tupletNumerator, b.tupletDenominator].join(
      ':',
    )
  })
  const used = new Set<number>()
  const blocks: number[][][] = []
  const minimum = 4
  function scan(full: boolean, length = 0) {
    const matches = new Map<string, { starts: number[]; size: number }>()
    for (let start = 0; start < frames.length; start++) {
      const first = frames[start].beat
      if (!keys[start] || used.has(start)) continue
      if (full && start && frames[start - 1].beat.voice === first.voice) continue
      let end = start + length
      if (full) {
        end = start + 1
        while (end < frames.length && frames[end].beat.voice === first.voice) end++
      }
      if (end - start < minimum || end > frames.length) continue
      const tokens = [String(first.voice.index)]
      if (full) tokens.push(String(first.playbackStart))
      let varied = false
      for (let j = start; j < end; j++) {
        const b = frames[j].beat
        const rest = j === start ? 0 : gap(frames[j - 1].beat, b)
        if (used.has(j) || !keys[j] || b.voice.index !== first.voice.index || rest < 0 || rest >= 960) {
          tokens.length = 0
          break
        }
        tokens.push(rest + ':' + keys[j])
        if (tones[j] !== tones[start]) varied = true
      }
      if (!tokens.length || !varied) continue
      const key = tokens.join('|')
      const match = matches.get(key) ?? { starts: [], size: end - start }
      if (!match.starts.length || start >= match.starts.at(-1)! + match.size) match.starts.push(start)
      matches.set(key, match)
    }
    for (const { starts, size } of matches.values()) {
      if (starts.length < 2) continue
      const free = starts.filter((i) => {
        for (let j = i; j < i + size; j++) if (used.has(j)) return false
        return true
      })
      if (free.length < 2) continue
      const block = Array.from({ length: size }, (_, j) => free.map((i) => i + j))
      for (const col of block) for (const i of col) used.add(i)
      blocks.push(block)
    }
  }
  scan(true)
  // Also catch pickups, motifs repeated within a bar and across barlines.
  for (let length = 16; length >= minimum; length--) scan(false, length)
  return blocks
}

export function pattern(
  kind: Pattern['kind'],
  starts: number[],
  length: number,
  frames: Event[],
  status: Pattern['status'],
): Pattern {
  return { kind, starts: starts.map((i) => where(frames[i].beat)), length, status }
}

// Rebuild groups from the source and read the actual frets from the reimport.
// A protected, already inconsistent passage may remain untouched.
export function auditPatterns(source: Score, output: Score, r: Range) {
  const errors: string[] = []
  for (const staff of scope(source, r).staves) {
    if (staff.isPercussion || !staff.tuning.length) continue
    const frames = staff.bars
      .flatMap((bar) =>
        bar.voices.flatMap((v) =>
          v.beats
            .filter((b) => b.notes.length)
            .map((beat) => ({
              beat,
              inside: bar.index + 1 >= r.from && bar.index + 1 <= r.to,
            })),
        ),
      )
      .sort((a, b) => a.beat.absolutePlaybackStart - b.beat.absolutePlaybackStart)
    const groups = strums(frames)
    function verify(indices: number[], kind: string) {
      if (errors.length >= 12) return
      const actual = indices.map((i) => gripKey(find(output, where(frames[i].beat))?.notes ?? []))
      if (
        new Set(actual).size === 1 ||
        actual.every((key, j) => key === gripKey(frames[indices[j]].beat.notes))
      )
        return
      const bars = [...new Set(indices.map((i) => where(frames[i].beat).bar))]
      errors.push('T' + r.track + ' ' + kind + '弦品不一致，小节 ' + bars.join('、'))
    }
    for (const g of groups) verify(g, '连续扫弦')
    for (const block of riffBlocks(frames, new Set(groups.flat())))
      for (const col of block) verify(col, '重复 riff ')
  }
  return [...new Set(errors)]
}
