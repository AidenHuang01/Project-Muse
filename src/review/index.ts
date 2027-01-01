import { check, type Score } from '../score'
import type { Take, TakeSettings } from '../takes'
import type { Frame, PlayedNote } from '../transcribe'
import { median } from './align'
import { evaluate, refineAttacks } from './evaluate'
import { activity, counts } from './measure'
import { clockRuns, scoreTimeline, timedPassages, type Passage } from './timeline'

export type NoteFile = Omit<Take, 'notes'> & TakeSettings & { notes: PlayedNote[]; format: string }
export type ReviewOptions = {
  track?: number
  from?: number
  to?: number
  startMs?: number
  endMs?: number
  mode?: 'auto' | 'free' | 'playback'
  latencyMs?: number
  subdivision?: number
}

export function checkRecording(data: NoteFile) {
  check(
    data?.format === 'muse-monophonic-v1' &&
      Number.isFinite(data.durationMs) &&
      data.durationMs > 0 &&
      data.durationMs <= 601000 &&
      Array.isArray(data.notes),
    '需要 Muse 的 notes.json',
  )
  let previous = -1
  for (const n of data.notes) {
    check(
      n &&
        Number.isInteger(n.startMs) &&
        n.startMs > previous &&
        n.startMs < data.durationMs &&
        Number.isFinite(n.durationMs) &&
        n.durationMs > 0 &&
        n.durationMs + n.startMs <= data.durationMs + 10 &&
        Number.isInteger(n.midi) &&
        n.midi > 0 &&
        n.midi <= 127 &&
        Number.isFinite(n.cents) &&
        Math.abs(n.cents) <= 50 &&
        Number.isFinite(n.clarity) &&
        n.clarity >= 0 &&
        n.clarity <= 1.01,
      '音符数据无效或未按时间排列',
    )
    previous = n.startMs
  }
}

export function review(data: NoteFile, score?: Score, options: ReviewOptions = {}, frames: Frame[] = []) {
  checkRecording(data)
  const { startMs = 0, endMs = data.durationMs, subdivision, latencyMs = 0, mode = 'auto' } = options
  check(
    [startMs, endMs].every(Number.isInteger) && startMs >= 0 && endMs > startMs && endMs <= data.durationMs,
    '请检查录音起止时间',
  )
  check(Number.isInteger(latencyMs) && Math.abs(latencyMs) <= 500, '延迟补偿范围为 -500 至 500 毫秒')
  check(['auto', 'free', 'playback'].includes(mode), '对齐模式无效')
  check(
    subdivision === undefined || [1, 2, 3, 4, 6, 8].includes(subdivision),
    '请指定每拍 1、2、3、4、6 或 8 个音',
  )
  const notes = data.notes.filter((n) => n.startMs >= startMs && n.startMs < endMs)
  const warnings: string[] = []
  const result = {
    format: 'muse-review-v1',
    take: data.id,
    recordedAt: data.recordedAt,
    window: { startMs, endMs },
    activity: activity(notes, subdivision),
    warnings,
  }
  if (!notes.length) warnings.push('这段录音没有稳定的单音。')
  if (!score) {
    check(
      mode !== 'playback' &&
        options.track === undefined &&
        options.from === undefined &&
        options.to === undefined &&
        !latencyMs,
      '对照分析需要指定参考乐谱',
    )
    if (subdivision && !result.activity.conditionalBpm) warnings.push('连续等分音不足，无法可靠换算速度。')
    return { ...result, comparison: undefined }
  }

  const ref = data.reference
  const sameTitle = !!(ref && score.title && ref.title === score.title)
  const track = options.track ?? (sameTitle ? ref!.track : 0)
  const { from, to = from } = options
  check((from === undefined) === (to === undefined), '请同时指定起止小节')
  const timeline = scoreTimeline(score, track, from, to)
  check(timeline.targets.length, '范围内没有可比对的单音，请选择其他音轨或小节')
  const runs =
    ref && mode !== 'free' && Array.isArray(ref.positions) ? clockRuns(ref.positions, data.durationMs) : []
  const playback = mode === 'playback' || (mode === 'auto' && sameTitle && !!runs.length)
  check(!playback || runs.length, '没有连续的播放记录，请用自由演奏模式')
  check(!latencyMs || playback, '只有跟谱录音可补偿播放延迟')
  const locate = !playback && from === undefined
  const passages: Passage[] = playback
    ? timedPassages(timeline, runs, startMs, endMs, latencyMs, ref?.range)
    : [{ ...timeline, pass: 1, startMs, endMs }]
  check(passages.length, '播放记录与选定小节没有重叠，请核对音轨、小节或改用自由演奏')
  const attacks = refineAttacks(notes, frames)
  const results = passages.map((p) => evaluate(p, attacks, frames, locate)).filter((r) => r !== undefined)
  const events = results.flatMap((r) => r.events)
  const extra = results.flatMap((r) => r.extra)
  const anchors = results.reduce((s, r) => s + r.anchors, 0)
  const stats = counts(events)
  const segments = playback
    ? results.map((r) => ({
        pass: r.pass,
        startMs: r.startMs,
        endMs: r.endMs,
        from: r.events[0].bar,
        to: r.events.at(-1)!.bar,
        firstTick: r.events[0].tick,
        lastTick: r.events.at(-1)!.tick,
        loopTargets: r.loopTargets,
        complete: r.loopTargets === undefined ? undefined : r.loopTargets === r.events.length,
        ...counts(r.events),
        anchors: r.anchors,
        bpm: r.bpm,
        extraCount: r.extra.length,
      }))
    : []
  const completeTempos = segments.flatMap((s) => (s.complete && s.bpm ? [s.bpm] : []))
  const tempos = completeTempos.length ? completeTempos : results.flatMap((r) => (r.bpm ? [r.bpm] : []))
  const matchedNotes = events.filter((e) => e.heardMs !== undefined).length
  const reliable =
    playback ||
    (anchors >= Math.min(4, timeline.targets.length) &&
      anchors >= events.length * 0.4 &&
      (!locate || anchors >= Math.min(notes.length, timeline.targets.length) * 0.25))
  if (!reliable) warnings.push('匹配依据不足，请核对曲目、音轨和录音范围。已隐藏速度和命中率。')
  if (!frames.length && events.some((e) => e.target.includes('滑') || e.target.includes('推')))
    warnings.push('未读取配套 WAV，滑弦与推弦只显示起音。')
  if (timeline.excluded.some((g) => events.some((e) => Math.abs(g.start - e.tick) < 3840)))
    warnings.push('和弦及不支持的技巧不参与单音评分。')
  if (!playback && ref && !sameTitle) warnings.push('已改用所选曲目，未采用录音时的播放器时钟。')
  if (!playback && locate && reliable) warnings.push('仅统计自动定位的片段，首尾漏音请指定小节后核对。')
  if (playback && latencyMs === 0) warnings.push('未补偿设备延迟，持续偏晚可能与输入设备有关。')
  return {
    ...result,
    comparison: {
      mode: playback ? ('playback' as const) : ('free' as const),
      located: locate,
      reliable,
      score: score.title,
      track,
      trackName: score.tracks[track].name,
      from: from ?? events[0]?.bar,
      to: to ?? events.at(-1)?.bar,
      latencyMs,
      pitchToleranceCents: 30,
      anchors,
      matchedNotes,
      passes: results.length,
      segments,
      bpm: reliable && tempos.length ? Math.round(median(tempos) * 10) / 10 : undefined,
      ...stats,
      hitRate: reliable ? stats.hitRate : undefined,
      events,
      extra,
      bars: reliable ? results.flatMap((r) => r.bars) : [],
      figures: reliable ? results.flatMap((r) => r.figures) : [],
      beats: reliable ? results.flatMap((r) => r.beats) : [],
    },
  }
}

export type Review = ReturnType<typeof review>
export type Comparison = NonNullable<Review['comparison']>
