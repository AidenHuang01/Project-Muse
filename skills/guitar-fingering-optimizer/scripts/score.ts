import { exporter, importer, midi, model, Settings } from '@coderline/alphatab'
export type Score = model.Score
export type Note = model.Note
export type Beat = model.Beat
export type Range = { track: number; from: number; to: number }
export type Address = {
  track: number
  staff: number
  bar: number
  voice: number
  beat: number
  note: number
}
export type Edit = Address & {
  op: 'move' | 'add' | 'delete' | 'duration'
  string?: number
  fret?: number
  duration?: number
}
export const load = (bytes: Uint8Array) =>
  importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), new Settings())
export const gp = (s: Score) => new exporter.Gp7Exporter().export(s)
export const json = model.JsonConverter.scoreToJson.bind(model.JsonConverter)
export const parse = (text: string) => model.JsonConverter.jsonToScore(text, new Settings())
export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg)
}
export function scope(s: Score, r: Range) {
  check(
    [r.track, r.from, r.to].every(Number.isInteger) &&
      s.tracks[r.track] &&
      r.from >= 1 &&
      r.to <= s.masterBars.length &&
      r.to >= r.from,
    '音轨或小节范围无效',
  )
  return s.tracks[r.track]
}
export function where(b: Beat, n = 0): Address {
  const v = b.voice,
    x = v.bar
  return {
    track: x.staff.track.index,
    staff: x.staff.index,
    bar: x.index + 1,
    voice: v.index,
    beat: b.index,
    note: n,
  }
}
export function find(s: Score, a: Address) {
  return s.tracks[a.track]?.staves[a.staff]?.bars[a.bar - 1]?.voices[a.voice]?.beats[a.beat]
}
export function inspect(s: Score) {
  return {
    title: s.title,
    artist: s.artist,
    music: s.music,
    words: s.words,
    tempo: s.tempo,
    bars: s.masterBars.length,
    meter: meter(s.masterBars[0]),
    tracks: s.tracks.map((t) => ({
      index: t.index,
      name: t.name,
      program: t.playbackInfo.program,
      staves: t.staves.map((x) => ({
        index: x.index,
        tuning: x.tuning,
        capo: x.capo,
        transposition: x.transpositionPitch,
        percussion: x.isPercussion,
        bars: x.bars.length,
      })),
    })),
  }
}
const meter = (b: model.MasterBar) => [b.timeSignatureNumerator, b.timeSignatureDenominator]
const noteFields = [
  'accentuated',
  'bendType',
  'bendStyle',
  'bendPoints',
  'isContinuedBend',
  'isLeftHandTapped',
  'isHammerPullOrigin',
  'isSlurDestination',
  'isSlurOrigin',
  'harmonicType',
  'harmonicValue',
  'isGhost',
  'isLetRing',
  'isPalmMute',
  'isDead',
  'isStaccato',
  'slideInType',
  'slideOutType',
  'vibrato',
  'isTieDestination',
  'leftHandFinger',
  'rightHandFinger',
  'trillValue',
  'trillSpeed',
  'durationPercent',
  'dynamics',
  'ornament',
  'percussionArticulation',
] as const
const beatFields = [
  'whammyStyle',
  'ottava',
  'isLegatoOrigin',
  'isLegatoDestination',
  'isLetRing',
  'isPalmMute',
  'fade',
  'pop',
  'slap',
  'tap',
  'slashed',
  'deadSlapped',
  'brushType',
  'brushDuration',
  'whammyBarType',
  'whammyBarPoints',
  'vibrato',
  'graceType',
  'pickStroke',
  'tremoloPicking',
  'crescendo',
  'golpe',
  'dynamics',
  'wahPedal',
  'barreFret',
  'barreShape',
  'rasgueado',
] as const
function pick<T, K extends keyof T>(obj: T, keys: readonly K[], base: T) {
  return Object.fromEntries(keys.filter((k) => !Object.is(obj[k], base[k])).map((k) => [k, obj[k]]))
}
const emptyNote = new model.Note(),
  emptyBeat = new model.Beat()
export function technique(n: Note) {
  const links = [
    n.tieOrigin,
    n.tieDestination,
    n.hammerPullOrigin,
    n.hammerPullDestination,
    n.slideOrigin,
    n.slideTarget,
    n.slurOrigin,
    n.slurDestination,
    n.bendOrigin,
  ]
  return {
    ...pick(n, noteFields, emptyNote),
    links: links.some(Boolean)
      ? links.map((x) =>
          x ? [x.beat.voice.bar.index, x.beat.voice.index, x.beat.index, x.realValue, x.string] : null,
        )
      : undefined,
  }
}
export function protectedReason(b: Beat) {
  if (b.notes.some((n) => n.bendType || n.bendPoints || n.isContinuedBend || n.bendOrigin))
    return '推弦或延续推弦'
  if (b.notes.some((n) => n.harmonicType)) return '泛音'
  if (b.isPalmMute || b.notes.some((n) => n.isPalmMute)) return '掌根制音 Palm Mute'
  if (b.isLetRing || b.notes.some((n) => n.isLetRing)) return '延音 Let Ring'
  if (b.chord) return '和弦图'
  if (b.notes.some((n) => n.isTieDestination || n.tieOrigin || n.tieDestination)) return '连音线'
  if (
    b.notes.some(
      (n) =>
        n.isHammerPullOrigin ||
        n.hammerPullOrigin ||
        n.hammerPullDestination ||
        n.slideInType ||
        n.slideOutType ||
        n.slideOrigin ||
        n.slideTarget,
    )
  )
    return '击勾弦或滑音'
  if (
    b.notes.some(
      (n) =>
        n.isDead ||
        n.trillValue >= 0 ||
        n.isLeftHandTapped ||
        n.leftHandFinger >= 0 ||
        n.rightHandFinger >= 0 ||
        n.ornament ||
        n.vibrato ||
        n.slurOrigin ||
        n.slurDestination ||
        n.isSlurDestination ||
        n.isGhost ||
        n.durationPercent !== 1,
    )
  )
    return '特殊技巧或指定手指'
  if (
    b.graceType ||
    b.brushType ||
    b.whammyBarType ||
    b.slap ||
    b.pop ||
    b.tap ||
    b.isLegatoOrigin ||
    b.isLegatoDestination ||
    b.rasgueado ||
    b.tremoloPicking ||
    b.vibrato ||
    b.barreFret >= 0 ||
    b.ottava !== emptyBeat.ottava
  )
    return '特殊奏法'
  return ''
}
function timing(b: Beat) {
  return {
    tick: b.absolutePlaybackStart,
    start: b.playbackStart,
    length: b.playbackDuration,
    duration: b.duration,
    dots: b.dots,
    tuplet: [b.tupletNumerator, b.tupletDenominator],
  }
}
function chord(b: Beat) {
  const c = b.chord
  return c ? { name: c.name, strings: c.strings, firstFret: c.firstFret, barres: c.barreFrets } : null
}
function measure(m: model.MasterBar) {
  return {
    bar: m.index + 1,
    start: m.start,
    meter: meter(m),
    tempo: m.tempoAutomations.map((a) => [a.ratioPosition, a.value, a.isLinear]),
    repeat: [m.isRepeatStart, m.repeatCount, m.alternateEndings],
    feel: m.tripletFeel,
  }
}
export function excerpt(s: Score, r: Range) {
  const t = scope(s, r)
  return {
    title: s.title,
    track: inspect(s).tracks[t.index],
    tempo:
      s.masterBars
        .slice(0, r.from)
        .flatMap((m) => m.tempoAutomations)
        .at(-1)?.value ?? s.tempo,
    staves: t.staves.map((st) => ({
      staff: st.index,
      bars: st.bars.slice(r.from - 1, r.to).map((x) => ({
        ...measure(x.masterBar),
        voices: x.voices.map((v) => ({
          voice: v.index,
          beats: v.beats.map((b) => ({
            beat: b.index,
            ...timing(b),
            chord: chord(b),
            text: b.text,
            effects: pick(b, beatFields, emptyBeat),
            notes: b.notes.map((n, i) => ({
              note: i,
              pitch: n.realValue,
              string: n.string,
              fret: n.fret,
              effects: technique(n),
            })),
          })),
        })),
      })),
    })),
  }
}
export function readable(s: Score, r: Range) {
  const x = excerpt(s, r)
  return [
    x.title + ' / ' + x.track.name + ' @ ' + x.tempo,
    ...x.staves.flatMap((st) =>
      st.bars.flatMap((m) =>
        m.voices.map(
          (v) =>
            'staff ' +
            st.staff +
            ' | ' +
            m.bar +
            ' ' +
            m.meter.join('/') +
            ' v' +
            v.voice +
            ' | ' +
            v.beats
              .map(
                (b) =>
                  b.beat +
                  '@' +
                  b.tick +
                  '+' +
                  b.length +
                  ' ' +
                  (b.chord?.name ?? '') +
                  '[' +
                  (b.notes
                    .map(
                      (n) =>
                        n.pitch +
                        '=' +
                        n.string +
                        ':' +
                        n.fret +
                        (JSON.stringify(n.effects) !== '{}' ? JSON.stringify(n.effects) : ''),
                    )
                    .join(' ') || 'rest') +
                  ']',
              )
              .join(' | '),
        ),
      ),
    ),
  ].join('\n')
}
export function edit(s: Score, e: Edit) {
  const b = find(s, e)
  check(b, '节拍不存在')
  const st = b.voice.bar.staff,
    n = b.notes[e.note]
  check(!st.isPercussion && st.tuning.length, '仅支持有调弦的弦乐')
  if (e.op === 'duration') {
    check([1, 2, 4, 8, 16, 32, 64, 128].includes(e.duration!), '时值无效')
    b.duration = e.duration!
  } else if (e.op === 'delete') {
    check(n, '音符不存在')
    b.removeNote(n)
  } else {
    check(e.op === 'move' || e.op === 'add', '未知修改')
    check(
      Number.isInteger(e.string) &&
        e.string! >= 1 &&
        e.string! <= st.tuning.length &&
        Number.isInteger(e.fret) &&
        e.fret! >= 0 &&
        e.fret! <= 36,
      '弦品无效',
    )
    const note = e.op === 'add' ? new model.Note() : n
    check(note, '音符不存在')
    check(!b.notes.some((x) => x !== note && x.string === e.string), '同弦冲突')
    note.string = e.string!
    note.fret = e.fret!
    if (e.op === 'add') {
      b.isEmpty = false
      b.addNote(note)
    }
  }
  return parse(json(s))
}
function events(s: Score) {
  const f = new midi.MidiFile()
  const g = new midi.MidiFileGenerator(s, new Settings(), new midi.AlphaSynthMidiFileHandler(f))
  g.generate()
  return f.events
    .filter(
      (e) =>
        e instanceof midi.NoteEvent ||
        e instanceof midi.TempoChangeEvent ||
        e instanceof midi.PitchBendEvent ||
        e instanceof midi.NoteBendEvent ||
        e instanceof midi.ProgramChangeEvent ||
        e instanceof midi.ControlChangeEvent,
    )
    .map((e) => JSON.stringify(e))
    .sort()
}
const str = JSON.stringify
export type Change = Address & { before: number[] | null; after: number[] | null; oldNote: number }
function loc(n?: Note) {
  return n ? [n.string, n.fret, n.realValue] : null
}
export function compare(a: Score, b: Score) {
  const errors = new Set<string>(),
    warnings = new Set<string>(),
    changes: Change[] = []
  const rhythmChanges: Array<Address & { before: number; after: number }> = []
  const status = { structure: true, pitchAndChords: true, rhythm: true, technique: true, midi: true }
  function fail(k: keyof typeof status, info: string) {
    status[k] = false
    if (errors.size < 30) errors.add(k + ' ' + info)
  }
  if (str(inspect(a)) !== str(inspect(b))) fail('structure', '曲目信息、音轨、调弦或速度变化')
  for (const m of a.masterBars)
    if (!b.masterBars[m.index] || str(measure(m)) !== str(measure(b.masterBars[m.index])))
      fail('rhythm', '小节 ' + (m.index + 1))
  for (const t of a.tracks)
    for (const st of t.staves)
      for (const bar of st.bars) {
        const other = b.tracks[t.index]?.staves[st.index]?.bars[bar.index]
        const at = 'T' + t.index + ' S' + st.index + ' #' + (bar.index + 1)
        if (!other || other.voices.length !== bar.voices.length) {
          fail('structure', at)
          continue
        }
        for (const v of bar.voices) {
          const beats = other.voices[v.index].beats
          if (beats.length !== v.beats.length) fail('rhythm', at)
          for (const x of v.beats) {
            const y = beats[x.index]
            if (!y) continue
            if (str(timing(x)) !== str(timing(y))) {
              fail('rhythm', at)
              if (x.playbackDuration !== y.playbackDuration)
                rhythmChanges.push({ ...where(x), before: x.playbackDuration, after: y.playbackDuration })
            }
            if (
              str(chord(x)) !== str(chord(y)) ||
              str(pick(x, beatFields, emptyBeat)) !== str(pick(y, beatFields, emptyBeat))
            )
              fail('technique', at)
            if (str([x.text, x.lyrics]) !== str([y.text, y.lyrics])) warnings.add('文字或歌词变化 ' + at)
            // Match techniques to a string as well as a pitch for unison doublings.
            const notes = (p: Beat) =>
              p.notes
                .map((n) => {
                  const unison = p.notes.some((m) => m !== n && m.realValue === n.realValue)
                  return str([n.realValue, unison ? n.string : null, technique(n)])
                })
                .sort()
            const sameEffects = str(notes(x)) === str(notes(y))
            const pitches = (p: Beat) => p.notes.map((n) => n.realValue).sort()
            if (str(pitches(x)) !== str(pitches(y))) fail('pitchAndChords', at)
            else if (!sameEffects) fail('technique', at)
            const pool = y.notes.slice()
            const pairs = x.notes.map((n) => {
              const i = pool.findIndex((q) => str(loc(q)) === str(loc(n)))
              return i < 0 ? null : pool.splice(i, 1)[0]
            })
            const changed = x.notes.filter((_, i) => !pairs[i])
            for (const n of changed) {
              const q = pool.splice(
                Math.max(
                  0,
                  pool.findIndex((z) => z.realValue === n.realValue),
                ),
                1,
              )[0]
              changes.push({
                ...where(x, q?.index ?? n.index),
                oldNote: n.index,
                before: loc(n),
                after: loc(q),
              })
            }
            for (const q of pool)
              changes.push({ ...where(x, q.index), oldNote: -1, before: null, after: loc(q) })
            if ((changed.length || pool.length) && protectedReason(x))
              fail('technique', at + ' ' + protectedReason(x))
          }
        }
      }
  if (
    str([a.album, a.copyright, a.subTitle, a.notices, a.instructions, a.tab]) !==
    str([b.album, b.copyright, b.subTitle, b.notices, b.instructions, b.tab])
  )
    warnings.add('专辑、版权、制谱或备注信息变化')
  const l = events(a),
    r = events(b)
  if (l.length !== r.length || l.some((x, i) => x !== r[i]))
    fail('midi', '音符开关、速度、力度或控制事件变化')
  return {
    valid: Object.values(status).every(Boolean),
    status,
    errors: [...errors],
    warnings: [...warnings],
    changes,
    rhythmChanges,
  }
}
export function roundtrip(s: Score) {
  const bytes = gp(s),
    score = load(bytes),
    report = compare(s, score)
  return { bytes, score, report }
}
