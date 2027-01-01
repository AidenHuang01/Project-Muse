import { useEffect, useRef } from 'react'
import * as at from '@coderline/alphatab'
import type { Change } from './score'
import { annotateChords } from './chords'
import { address, noteAt, type Selection } from './address'
export { address, type Selection } from './address'
export type API = at.AlphaTabApi
export type Position = {
  currentTime: number
  endTime: number
  currentTick: number
  endTick: number
  originalTempo: number
}
function configureNotation(settings: at.Settings, profile: at.StaveProfile, scale: number) {
  settings.display.staveProfile = profile
  settings.display.scale = scale
  // Automatic checks the imported staff's showStandardNotation flag, even in a tab-only view.
  settings.notation.rhythmMode =
    profile === at.StaveProfile.Tab ? at.TabRhythmMode.ShowWithBars : at.TabRhythmMode.Hidden
}

function markChanges(score: at.model.Score, marks: Selection[] | undefined) {
  const saved = new Map<at.model.Note, at.model.Note['style']>()
  const color = at.model.Color.fromJson('#ffb563')!
  for (const m of marks ?? []) {
    const note = noteAt(score, m)
    if (!note || saved.has(note)) continue
    saved.set(note, note.style)
    const style = new at.model.NoteStyle()
    style.colors.set(at.model.NoteSubElement.GuitarTabFretNumber, color)
    style.colors.set(at.model.NoteSubElement.StandardNotationNoteHead, color)
    note.style = style
  }
  return {
    marks,
    reset() {
      for (const [note, style] of saved) note.style = style
    },
  }
}

// Only verified equal-pitch fingerings reach this view. Re-engrave the in-memory
// notes without restarting the synth, replacing the tick cache or saving a file.
function showFingerings(score: at.model.Score, changes: Change[], side: 'before' | 'after') {
  const touched = new Set<at.model.Beat>()
  for (const c of changes) {
    const beat = score.tracks[c.track].staves[c.staff].bars[c.bar - 1].voices[c.voice].beats[c.beat]
    const note = beat.notes[c.note]
    const [string, fret] = c[side]!
    note.string = string
    note.fret = fret
    touched.add(beat)
  }
  for (const beat of touched) {
    beat.noteStringLookup.clear()
    beat.minStringNote = beat.maxStringNote = null
    for (const note of beat.notes) {
      beat.noteStringLookup.set(note.string, note)
      if (!note.isVisible) continue
      if (!beat.minStringNote || note.string < beat.minStringNote.string) beat.minStringNote = note
      if (!beat.maxStringNote || note.string > beat.maxStringNote.string) beat.maxStringNote = note
    }
  }
}

export function Sheet(p: {
  url: string
  track: number
  profile: at.StaveProfile
  scale: number
  chords: boolean
  silent?: boolean
  excerpt?: { from: number; to: number }
  onLayout?: (a: API) => void
  onLoad?: (api: API) => void
  onReady?: (api: API) => void
  onPlaying?: (v: boolean) => void
  onPosition?: (e: Position) => void
  onBar?: (n: number) => void
  onSelect?: (s: Selection) => void
  onError: (msg: string) => void
  marks?: Selection[]
  before?: Change[]
}) {
  const node = useRef<HTMLDivElement>(null),
    instance = useRef<API | null>(null),
    latest = useRef(p)
  const preview = useRef<Change[] | undefined>(undefined)
  const clearChords = useRef<ReturnType<typeof annotateChords> | undefined>(undefined)
  const highlights = useRef<ReturnType<typeof markChanges> | null>(null)
  const anchor = useRef<{ index: number; offset: number } | null>(null)
  latest.current = p
  useEffect(() => {
    const target = node.current!,
      controller = new AbortController()
    preview.current = undefined
    anchor.current = null
    const settings = new at.Settings()
    Object.assign(settings.core, { fontDirectory: '/font/', includeNoteBounds: true })
    Object.assign(settings.player, {
      playerMode: p.silent ? at.PlayerMode.Disabled : at.PlayerMode.EnabledSynthesizer,
      enablePlaybackRangeSelection: false,
      resetPlaybackRangeOnClick: false,
      positionUpdateIntervalInMilliseconds: 60,
      soundFont: '/soundfont/sonivox.sf2',
      enableCursor: true,
      enableAnimatedBeatCursor: true,
      enableElementHighlighting: true,
      enableSeekToClick: !p.silent,
      scrollElement: target.parentElement,
      scrollMode: at.ScrollMode.OffScreen,
      scrollOffsetY: -55,
    })
    settings.display.padding = [28, 28, 28, 60]
    if (p.excerpt) {
      settings.display.startBar = p.excerpt.from
      settings.display.barCount = p.excerpt.to - p.excerpt.from + 1
      settings.display.padding = [14, 24, 14, 30]
    }
    configureNotation(settings, p.profile, p.scale)
    // The workspace header already presents title, credits and tuning.
    for (let i = at.NotationElement.ScoreTitle; i <= at.NotationElement.ChordDiagrams; i++)
      settings.notation.elements.set(i, false)
    const res = settings.display.resources,
      color = at.model.Color.fromJson
    res.elementFonts.set(
      at.NotationElement.EffectChordNames,
      new at.model.Font('Arial', 14, at.model.FontStyle.Plain, at.model.FontWeight.Bold),
    )
    res.mainGlyphColor = color('#edf0f5')!
    res.secondaryGlyphColor = color('#b3bdc7')!
    res.staffLineColor = color('#59616a')!
    res.barSeparatorColor = color('#9199a4')!
    res.barNumberColor = color('#8d99ac')!
    const api = (instance.current = new at.AlphaTabApi(target, settings))
    api.error.on((e) => latest.current.onError(String(e)))
    api.playerReady.on(() => latest.current.onReady?.(api))
    api.postRenderFinished.on(() => {
      if (controller.signal.aborted) return
      latest.current.onLayout?.(api)
      const saved = anchor.current
      anchor.current = null
      if (saved && target.parentElement) {
        const bar = api.boundsLookup?.findMasterBarByIndex(saved.index)
        if (bar) {
          target.parentElement.scrollTop = bar.realBounds.y - saved.offset
          return
        }
      }
      if (!p.silent && api.isReadyForPlayback) api.scrollToCursor()
    })
    api.playerStateChanged.on((e) => latest.current.onPlaying?.(e.state === at.synth.PlayerState.Playing))
    api.playerPositionChanged.on((e) => latest.current.onPosition?.(e))
    api.activeBeatsChanged.on((e) => {
      const b = e.activeBeats[0]
      if (b) latest.current.onBar?.(b.voice.bar.index + 1)
    })
    api.beatMouseDown.on((b) => latest.current.onSelect?.(address(b)))
    api.noteMouseDown.on((n) => latest.current.onSelect?.(address(n.beat, n.index)))
    fetch(p.url, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error('读取失败')
        const data = new Uint8Array(await r.arrayBuffer())
        if (controller.signal.aborted) return
        const s = at.importer.ScoreLoader.loadScoreFromBytes(data, settings)
        highlights.current = markChanges(s, latest.current.marks)
        preview.current = latest.current.before
        if (preview.current) showFingerings(s, preview.current, 'before')
        if (latest.current.chords) clearChords.current = annotateChords(s)
        api.renderScore(s, [s.tracks[latest.current.track] ? latest.current.track : 0])
        latest.current.onLoad?.(api)
      })
      .catch((e) => {
        if (!controller.signal.aborted) latest.current.onError(String(e))
      })
    return () => {
      controller.abort()
      clearChords.current = undefined
      highlights.current = null
      instance.current = null
      api.destroy()
      target.replaceChildren()
    }
  }, [p.url, p.silent, p.excerpt?.from, p.excerpt?.to])
  useEffect(() => {
    const a = instance.current!
    const updateChords = p.chords !== Boolean(clearChords.current) || p.before !== preview.current
    if (!a.score || (!updateChords && p.marks === highlights.current?.marks)) return
    const top = node.current!.parentElement!.scrollTop
    const row = a.boundsLookup?.staffSystems.find((s) => s.realBounds.y + s.realBounds.h > top + 20)
    const bar = row?.bars[0]
    if (bar) anchor.current = { index: bar.index, offset: bar.realBounds.y - top }
    if (updateChords) clearChords.current?.()
    if (p.before !== preview.current) {
      if (preview.current) showFingerings(a.score, preview.current, 'after')
      if (p.before) showFingerings(a.score, p.before, 'before')
    }
    preview.current = p.before
    if (updateChords) clearChords.current = p.chords ? annotateChords(a.score) : undefined
    if (highlights.current?.marks !== p.marks) {
      highlights.current?.reset()
      highlights.current = markChanges(a.score, p.marks)
    }
    a.render({ reuseViewport: true })
  }, [p.before, p.marks, p.chords])
  useEffect(() => {
    const a = instance.current!
    configureNotation(a.settings, p.profile, p.scale)
    if (a.score?.tracks[p.track]) {
      a.updateSettings()
      a.renderTracks([a.score.tracks[p.track]])
    }
  }, [p.track, p.profile, p.scale])
  return <div className="sheet" ref={node} />
}
