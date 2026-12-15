import { model } from '@coderline/alphatab'
import { detect } from '@tonaljs/chord-detect'

const flats = 'C Db D Eb E F Gb G Ab A Bb B'.split(' ')
const sharps = 'C C# D D# E F F# G G# A A# B'.split(' ')
const neutral = 'C C# D Eb E F F# G Ab A Bb B'.split(' ')

// Tonal expects the bass first. realValue already includes the tuning, capo
// and playback transposition. Diagram frets, on the other hand, are capo-relative.
function chordName(notes: model.Note[], key: number, cache: Map<string, string>) {
  const names = key < 0 ? flats : key > 0 ? sharps : neutral
  const pitches = [
    ...new Set(
      notes
        .map((n) => n.realValue)
        .sort((a, b) => a - b)
        .map((v) => names[v % 12]),
    ),
  ]
  if (pitches.length < 2) return ''
  const id = pitches.join(' ')
  if (!cache.has(id)) {
    const [symbol = ''] = detect(pitches, { compose: false })
    cache.set(
      id,
      symbol
        .replace(/^([A-G][b#]?)M(?=\/|$)/, '$1')
        .replaceAll('b', '♭')
        .replaceAll('#', '♯'),
    )
  }
  return cache.get(id)!
}

function infer(beat: model.Beat, cache: Map<string, string>) {
  const bar = beat.voice.bar
  const notes = beat.notes.filter((n) => n.isVisible && !n.isDead)
  if (notes.length < 2 || notes.some((n) => !n.isStringed || n.fret < 0 || n.harmonicType || n.bendType))
    return
  const strings = Array<number>(bar.staff.tuning.length).fill(-1)
  for (const n of notes) {
    const index = strings.length - n.string
    if (strings[index] !== -1) return
    strings[index] = n.fret
  }
  const pressed = strings.filter((f) => f > 0)
  // The native alphaTab diagram has five fret rows. Never draw a dot outside it.
  const high = Math.max(0, ...pressed)
  const low = Math.min(...pressed)
  if (high - low > 4) return
  const name = beat.chord?.name || chordName(notes, bar.keySignature, cache)
  if (!name) return
  const chord = new model.Chord()
  chord.name = name
  chord.strings = strings
  chord.firstFret = high > 5 ? low : 1
  chord.showDiagram = chord.showName = true
  return chord
}

// Only the browser's display copy receives inferred symbols. Keep GP annotations
// intact and remove generated IDs before recomputing a comparison's fingerings.
export function annotateChords(score: model.Score) {
  const cache = new Map<string, string>()
  const undo: Array<() => void> = []
  const inline = score.stylesheet.globalDisplayChordDiagramsInScore
  score.stylesheet.globalDisplayChordDiagramsInScore = true
  for (const track of score.tracks)
    for (const staff of track.staves) {
      if (staff.isPercussion || !staff.tuning.length) continue
      const original = staff.chords
      const generated = new Map<string, string>()
      const previous = new Map<number, model.Chord>()
      function display(beat: model.Beat, id: string | null) {
        const saved = beat.chordId
        if (saved === id) return
        beat.chordId = id
        undo.push(() => {
          beat.chordId = saved
        })
      }
      for (const bar of staff.bars)
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            if (beat.graceType) continue
            if (beat.notes.length && beat.notes.every((n) => n.isTieDestination)) {
              display(beat, null)
              continue
            }
            const source = beat.chord
            const chord = source?.strings.length ? source : infer(beat, cache)
            if (!chord) {
              if (beat.notes.length || beat.playbackDuration >= 960) previous.delete(voice.index)
              continue
            }
            const last = previous.get(voice.index)
            if (
              last &&
              last.strings.join() === chord.strings.join() &&
              (!source || last.name === chord.name)
            ) {
              display(beat, null)
              continue
            }
            previous.set(voice.index, chord)
            if (chord === source) continue
            const shape = JSON.stringify([chord.name, chord.strings, chord.firstFret])
            let id = generated.get(shape)
            if (!id) {
              id = 'muse-chord-' + generated.size
              while (staff.hasChord(id)) id += '_'
              generated.set(shape, id)
              staff.addChord(id, chord)
            }
            display(beat, id)
          }
        }
      undo.push(() => {
        for (const id of generated.values()) staff.chords?.delete(id)
        staff.chords = original
      })
    }
  return () => {
    for (const reset of undo) reset()
    score.stylesheet.globalDisplayChordDiagramsInScore = inline
  }
}
