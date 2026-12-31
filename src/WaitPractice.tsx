import { useEffect, useRef, useState } from 'react'
import { HandPalm, ArrowCounterClockwise } from '@phosphor-icons/react'
import { feedback, noteLabel, type Reading } from './guitar'
import { firstStep, practiceSteps, StrikeGate, type Step } from './practice'
import type { API } from './player'
import { describe, Motion } from './technique'

export type PracticePlayer = {
  source?: { songId: string; version: string; modified: number; range?: { from: number; to: number } }
  api: API
  track: number
  tick: number
  onBar: (bar: number) => void
  reset: number
  canWait: boolean
}

type Run = {
  steps: Step[]
  start: number
  index: number
  lap: number
  looping: boolean
}

export function WaitPractice({ player, reading }: { player: PracticePlayer; reading: Reading }) {
  const { api, track, tick, onBar } = player
  const [run, setRun] = useState<Run>()
  const gate = useRef<StrikeGate | null>(null)
  const motion = useRef<Motion | null>(null)
  const last = useRef<Reading | null>(null)
  const current = run?.steps[run.index]
  const note = current?.note

  function start(previous?: Run) {
    const cache = api.tickCache
    if (!cache) return
    const steps = previous?.steps ?? practiceSteps(cache, track)
    const start = previous?.start ?? firstStep(steps, tick)
    if (steps.length) api.pause()
    gate.current = new StrikeGate(reading)
    motion.current = null
    last.current = reading
    setRun({ steps, start, index: start, lap: 1, looping: !!cache.playbackRange })
  }

  useEffect(() => {
    if (!current) return
    api.tickPosition = current.tick
    onBar(current.note.beat.voice.bar.index + 1)
    // Paused seeks move alphaTab's cursor but don't trigger playback scrolling.
    const el = api.settings.player.scrollElement
    const bounds = api.boundsLookup?.findBeat(current.note.beat)?.barBounds.masterBarBounds.realBounds
    if (
      el instanceof HTMLElement &&
      bounds &&
      (bounds.y < el.scrollTop || bounds.y + bounds.h > el.scrollTop + el.clientHeight)
    ) {
      el.scrollTop = Math.max(0, bounds.y - 24)
    }
  }, [api, current, onBar])

  useEffect(() => {
    if (!run || !note || last.current === reading) return
    last.current = reading
    if (current.technique) {
      motion.current ??= new Motion(current.technique)
      if (!motion.current.read(reading)) return
      motion.current = null
      gate.current = new StrikeGate(reading)
    } else if (!gate.current?.accept(reading, note.realValue)) return
    const wrap = run.looping && run.index + 1 === run.steps.length
    setRun({ ...run, index: wrap ? 0 : run.index + 1, lap: run.lap + Number(wrap) })
  }, [reading, run, note, current])

  const same = note && gate.current?.waitingForAttack(note.realValue)
  const previous =
    run &&
    (run.index > run.start || run.lap > 1) &&
    reading.pitch &&
    gate.current?.waitingForAttack(reading.pitch.midi)
  const hint = !note
    ? ''
    : same
      ? '止音后再拨一次'
      : previous
        ? '上一音正确'
        : reading.pitch?.midi === note.realValue && Math.abs(reading.pitch.cents) <= 30
          ? '正在确认'
          : feedback(note.realValue, reading.pitch)
  const next = run && (run.steps[run.index + 1] ?? (run.looping ? run.steps[0] : null))
  return (
    <>
      <button
        className={run ? 'active' : 'wait-start'}
        aria-pressed={!!run}
        title="暂停伴奏，按谱弹对单音后自动前进"
        onClick={() => (run ? setRun(undefined) : start())}
      >
        <HandPalm />
        {run ? '退出等待' : '等待演奏'}
      </button>
      {run && (
        <div className="wait-row" role="region" aria-label="等待演奏练习">
          {note ? (
            <>
              <strong>
                请弹 {current.technique ? describe(current.technique) : noteLabel(note.realValue)}
              </strong>
              <span>
                {note.beat.voice.bar.staff.tuning.length + 1 - note.string} 弦 {note.fret} 品
                {current.technique?.landing && ' → ' + current.technique.landing.fret + ' 品'}
              </span>
              <b className={previous && !same ? 'matched' : reading.pitch && !same ? 'response' : ''}>
                {current.technique ? (motion.current?.prompt ?? '准备起音') : hint}
              </b>
              <small>
                {next
                  ? '下一音 ' + (next.technique ? describe(next.technique) : noteLabel(next.note.realValue))
                  : '最后一音'}
              </small>
              <span className="space" />
              {run.looping && <small>第 {run.lap} 轮</small>}
              <small>
                第 {run.index + 1} / {run.steps.length} 音
              </small>
            </>
          ) : run.steps.length ? (
            <strong>练习完成 · {run.steps.length - run.start} 个单音</strong>
          ) : (
            <span>当前范围没有可练习的吉他单音。请换音轨或调整小节范围。</span>
          )}
          {!!run.steps.length && (
            <button onClick={() => start(run)}>
              <ArrowCounterClockwise />
              重新练习
            </button>
          )}
        </div>
      )}
    </>
  )
}
