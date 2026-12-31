import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle, Eraser } from '@phosphor-icons/react'
import { StaveProfile, synth } from '@coderline/alphatab'
import { feedback, noteLabel, type Reading } from './guitar'
import { practiceSteps } from './practice'
import { FollowJudge, type Mark } from './follow'
import type { API } from './player'
import { describe } from './technique'

function heardLabel({ heard, step }: Mark) {
  if (!heard) return '未检出'
  if (!step.technique && heard.midi === step.note.realValue && Math.abs(heard.cents) > 30)
    return heard.cents > 0 ? '偏高' : '偏低'
  return noteLabel(heard.midi)
}

const Results = memo(function Results({ api, marks }: { api: API; marks: Map<number, Mark> }) {
  const [, redraw] = useState(0)
  // The worker sends note bounds separately, after renderFinished.
  useEffect(() => api.postRenderFinished.on(() => redraw((x) => x + 1)), [api])
  const host = api.settings.player.scrollElement
  if (!(host instanceof HTMLElement)) return null
  const list = Array.from(marks.values())
  const last = list.at(-1)
  const counts = { correct: 0, wrong: 0, missed: 0 }
  for (const m of list) counts[m.result]++
  return (
    <>
      <span className="correct">✓ 弹对 {counts.correct}</span>
      <span className="wrong">× 弹错 {counts.wrong}</span>
      <span className="missed">– 未检出 {counts.missed}</span>
      <span className="follow-detail">
        {last
          ? '第 ' +
            (last.step.note.beat.voice.bar.index + 1) +
            ' 小节 · 目标 ' +
            (last.step.technique ? describe(last.step.technique) : noteLabel(last.step.note.realValue)) +
            ' · ' +
            (last.reason ??
              (last.heard
                ? '实弹 ' +
                  noteLabel(last.heard.midi) +
                  (last.result === 'wrong' ? ' · ' + feedback(last.step.note.realValue, last.heard) : '')
                : '未检出'))
          : '正常播放即可跟弹 · 仅判断单音'}
      </span>
      {createPortal(
        <div className="score-marks">
          {list.map((mark) => {
            const { note, technique } = mark.step
            const beats = api.boundsLookup?.findBeats(note.beat)
            const bounds = beats?.at(-1)
            if (!bounds) return null
            const headsFor = (id: number, boxes: typeof beats) =>
              boxes?.flatMap(
                (b) => b.notes?.filter((n) => n.note.id === id).map((n) => n.noteHeadBounds) ?? [],
              ) ?? []
            const heads = headsFor(note.id, beats)
            const head = heads.at(-1)
            const landing = technique?.landing
            if (landing) heads.push(...headsFor(landing.id, api.boundsLookup?.findBeats(landing.beat)))
            const { y, h } = bounds.barBounds.visualBounds
            const center = head ? head.y + head.h / 2 : y + h / 2
            const tab = api.settings.display.staveProfile !== StaveProfile.Score
            // For a single note the other half of the TAB staff is free. Keep
            // labels off stems, rhythm beams and chord diagrams outside the staff.
            const top = tab
              ? center + (center < y + h / 2 ? 1 : -1) * Math.max(18, h * 0.38)
              : center < y + h / 2
                ? Math.min(y, center) - 16
                : Math.max(y + h, center) + 16
            const actual = heardLabel(mark)
            const label =
              '第 ' +
              (note.beat.voice.bar.index + 1) +
              ' 小节 · ' +
              (technique ? describe(technique) : noteLabel(note.realValue)) +
              ' · ' +
              (mark.result === 'correct' ? '弹对' : mark.result === 'missed' ? '未检出' : '弹错 ' + actual)
            return (
              <div key={note.id} className={mark.result}>
                {heads.map((box, i) => (
                  <span
                    key={i}
                    className="mark-ring"
                    style={{
                      left: box.x - 2,
                      top: box.y - 1,
                      width: box.w + 4,
                      height: box.h + 2,
                    }}
                  />
                ))}
                <span
                  className={'score-mark ' + mark.result}
                  aria-label={label}
                  style={{ left: bounds.onNotesX, top }}
                >
                  {mark.result === 'correct' ? '✓' : mark.result === 'missed' ? '–' : actual}
                </span>
              </div>
            )
          })}
        </div>,
        host,
      )}
    </>
  )
})

export function FollowPractice({ api, track, reading }: { api: API; track: number; reading: Reading }) {
  const [enabled, setEnabled] = useState(true)
  const [marks, setMarks] = useState<Map<number, Mark>>(new Map())
  const consume = useRef<((r: Reading) => void) | null>(null)
  useEffect(() => {
    if (!enabled || !api.tickCache) return
    const cache = api.tickCache
    const record = (mark: Mark) =>
      setMarks((prev) => {
        // Repeats share the same printed note. Keep its latest performance.
        const copy = new Map(prev)
        copy.delete(mark.step.note.id)
        copy.set(mark.step.note.id, mark)
        return copy
      })
    let range = cache.playbackRange
    let judge = new FollowJudge(practiceSteps(cache, track), record)
    let clock: { at: number; tick: number; rate: number } | undefined
    let wrapped = false
    const offState = api.playerStateChanged.on(() => {
      clock = undefined
      judge.seek()
    })
    const offFinish = api.playerFinished.on(() => {
      if (clock) judge.finish()
      wrapped = true
      clock = undefined
    })
    const offPosition = api.playerPositionChanged.on((e) => {
      if (range !== cache.playbackRange) {
        range = cache.playbackRange
        judge = new FollowJudge(practiceSteps(cache, track), record)
        clock = undefined
      }
      if (e.isSeek || api.playerState !== synth.PlayerState.Playing) {
        judge.seek(wrapped)
        clock = undefined
        return
      }
      wrapped = false
      if (clock && e.currentTick < clock.tick) judge.seek(true)
      // alphaTab uses 960 ticks per quarter. modifiedTempo includes speed.
      const rate = (e.modifiedTempo * 960) / 60000
      clock = { at: performance.now(), tick: e.currentTick, rate }
      judge.position(clock.tick, rate)
    })
    consume.current = (r) => {
      if (!clock) return
      const elapsed = performance.now() - clock.at
      if (elapsed > 150) return
      // Interpolate between cursor updates and center the ~43 ms audio window.
      judge.read(r, clock.tick + (elapsed - 21) * clock.rate, clock.rate)
    }
    return () => {
      offState()
      offFinish()
      offPosition()
      consume.current = null
    }
  }, [api, track, enabled])
  useEffect(() => consume.current?.(reading), [reading])
  return (
    <div className="follow-row" role="region" aria-label="跟弹结果">
      <button
        className={enabled ? 'active' : ''}
        aria-pressed={enabled}
        onClick={() => setEnabled(!enabled)}
      >
        <CheckCircle />
        跟弹标记
      </button>
      {enabled && (
        <>
          <Results api={api} marks={marks} />
          <button aria-label="清除标记" disabled={!marks.size} onClick={() => setMarks(new Map())}>
            <Eraser />
            清除标记
          </button>
        </>
      )}
    </div>
  )
}
