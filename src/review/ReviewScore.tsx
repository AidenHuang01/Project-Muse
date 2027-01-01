import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { noteAt } from '../address'
import { StaveProfile } from '@coderline/alphatab'
import { SkipForward, SkipBack } from '@phosphor-icons/react'
import { Sheet, type API, type Selection } from '../player'
import type { SavedReview } from './api'
import type { Event as Target } from './measure'
import type { Listen } from './ReviewTransport'

const labels = { hit: '命中', missed: '未检出', wrong: '音高偏差', uncertain: '待核对' }
const symbols = { hit: '✓', missed: '–', wrong: '×', uncertain: '?' }
const time = (e: Target) => e.heardMs ?? e.expectedMs
const needsListening = (e: Target) => e.status !== 'hit' || e.onTime === false
const key = (e: Selection) => [e.staff, e.bar, e.voice, e.beat, e.note].join('/')
const sign = (value: number) => (value > 0 ? '+' : '') + value
const short = (e: Target) =>
  '第 ' +
  e.bar +
  ' 小节 · 第 ' +
  +e.beat.toFixed(2) +
  ' 拍 · ' +
  e.target +
  (e.articulation ? ' ' + e.articulation : '')
const detail = (e: Target) =>
  [
    short(e),
    e.heard ? '检测 ' + e.heard : '',
    e.reason ?? (e.status === 'hit' ? '音高命中' : labels[e.status]),
    e.offsetMs != null ? '起音 ' + sign(e.offsetMs) + ' ms' : '',
  ]
    .filter(Boolean)
    .join(' · ')

// The cursor follows measured attack times. No constant-tempo grid can
// capture the rubato, skipped notes or pauses in a free performance.
function useCursor(audio: RefObject<HTMLAudioElement | null>, timeline: Target[]) {
  const [cursor, setCursor] = useState({ index: -1, active: false })
  useEffect(() => {
    const el = audio.current!
    let handle = 0,
      previous = -1,
      visible = false
    function update() {
      const ms = el.currentTime * 1000
      let lo = 0,
        hi = timeline.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (time(timeline[mid])! <= ms + 3) lo = mid + 1
        else hi = mid
      }
      const i = lo - 1
      const active = i >= 0 && ms <= Math.max(timeline[i].endMs ?? 0, time(timeline[i])! + 850)
      if (previous !== i || active !== visible) {
        previous = i
        visible = active
        setCursor({ index: i, active })
      }
    }
    function frame() {
      update()
      handle = requestAnimationFrame(frame)
    }
    function start() {
      cancelAnimationFrame(handle)
      frame()
    }
    function stop() {
      cancelAnimationFrame(handle)
      update()
    }
    el.addEventListener('play', start)
    el.addEventListener('pause', stop)
    el.addEventListener('seeked', update)
    if (!el.paused) start()
    else update()
    return () => {
      cancelAnimationFrame(handle)
      el.removeEventListener('play', start)
      el.removeEventListener('pause', stop)
      el.removeEventListener('seeked', update)
    }
  }, [audio, timeline])
  return {
    current: cursor.active ? timeline[cursor.index] : undefined,
    nearest: timeline[Math.max(0, cursor.index)],
  }
}

type Head = { left: number; top: number; width: number; height: number; barY: number; barHeight: number }
function headFor(api: API, s: Selection): Head | undefined {
  const note = api.score && noteAt(api.score, s)
  if (!note) return
  const locations = api.boundsLookup?.findBeats(note.beat)
  if (!locations) return
  for (const b of locations) {
    const box = b.notes?.find((n) => n.note.id === note.id)?.noteHeadBounds
    if (!box) continue
    const bar = b.barBounds.visualBounds
    return {
      left: box.x - 3,
      top: box.y - 2,
      width: box.w + 6,
      height: box.h + 4,
      barY: bar.y,
      barHeight: bar.h,
    }
  }
}

export function ReviewScore({
  report,
  audio,
  listen,
}: {
  report: SavedReview
  audio: RefObject<HTMLAudioElement | null>
  listen: Listen
}) {
  const c = report.comparison!,
    source = report.reference!
  const query = new URLSearchParams({ id: source.songId, file: source.version, v: String(source.modified) })
  const [layout, setLayout] = useState<{ api: API }>()
  const [error, setError] = useState('')
  const [follow, setFollow] = useState(true)
  const viewer = useRef<HTMLDivElement>(null)
  const timeline = useMemo(
    () => c.events.filter((e) => time(e) != null).sort((a, b) => time(a)! - time(b)!),
    [c],
  )
  const { current, nearest } = useCursor(audio, timeline)
  const [scrollPage, setScrollPage] = useState(0)
  const issues = useMemo(() => timeline.filter(needsListening), [timeline])
  const extent = useMemo(() => {
    let from = Infinity,
      to = 0
    for (const e of c.events) {
      from = Math.min(e.bar, from)
      to = Math.max(to, e.bar, e.landing?.bar ?? 0)
    }
    return { from, to }
  }, [c])
  const entries = useMemo(() => {
    const entries = new Map<string, { head: Head; events: Target[] }>()
    if (!layout) return entries
    for (const e of c.events) {
      for (const loc of [e.position, e.landing]) {
        if (!loc || loc.track !== c.track) continue
        const k = key(loc)
        let found = entries.get(k)
        if (!found) {
          const head = headFor(layout.api, loc)
          if (!head) continue
          found = { head, events: [] }
          entries.set(k, found)
        }
        found.events.push(e)
      }
    }
    return entries
  }, [layout, c])
  // If a printed note occurs several times, show the occurrence nearest
  // to the current performance. Use its exact GP address, never just pitch.
  const at = nearest ? time(nearest)! : 0
  const occurrence = (events: Target[]) =>
    events.length === 1
      ? events[0]
      : events.reduce((a, b) => {
          if (a === nearest || b === nearest) return a === nearest ? a : b
          if (nearest && a.pass !== b.pass) {
            if (a.pass === nearest.pass) return a
            if (b.pass === nearest.pass) return b
          }
          return Math.abs((time(a) ?? Infinity) - at) <= Math.abs((time(b) ?? Infinity) - at) ? a : b
        })
  const active = current?.position && entries.get(key(current.position))?.head
  const visible = useMemo(() => {
    const all = [...entries]
    if (all.length < 200) return all
    const top = scrollPage * 480
    return all.filter(([, v]) => v.head.top >= top - 480 && v.head.top < top + 1440)
  }, [entries, scrollPage])
  useEffect(() => {
    const el = viewer.current
    if (!follow || !el || !active) return
    if (
      active.barY < el.scrollTop + 8 ||
      active.barY + active.barHeight > el.scrollTop + el.clientHeight - 8
    ) {
      el.scrollTop = Math.max(0, active.barY - 42)
    }
  }, [active, follow])
  function jump(next: boolean) {
    const ms = audio.current!.currentTime * 1000
    const to = next
      ? (issues.find((e) => time(e)! > ms + 40) ?? issues[0])
      : (issues
          .slice()
          .reverse()
          .find((e) => time(e)! < ms - 100) ?? issues.at(-1))
    if (to) {
      setFollow(true)
      listen(time(to)!)
    }
  }
  if (error)
    return <p className="rec-error">无法加载报告对应的谱面，请核对原文件和版本后重新分析。{error}</p>
  if (!c.events[0]?.position)
    return <p className="rv-note">这份旧报告没有记录音符位置，请重新分析后查看。</p>
  return (
    <div className="rv-score">
      <div className="rv-row rv-keys">
        <span className="rv-hit">✓ 命中</span>
        <span className="rv-wrong">× 音高偏差</span>
        <span className="rv-missed">– 未检出</span>
        <span className="rv-uncertain">? 待核对</span>
        <span className="rv-time">↔ 起音偏差</span>
        <button className={follow ? 'active' : ''} aria-pressed={follow} onClick={() => setFollow(!follow)}>
          跟随滚动
        </button>
      </div>
      <div className="rv-row rv-reading">
        <div>
          {current ? (
            <>
              {c.passes > 1 ? '第 ' + current.pass + ' 段 · ' : ''}
              {detail(current)}
            </>
          ) : layout ? (
            '点谱上的音符，从原始录音对应位置回听。'
          ) : (
            '正在排版六线谱…'
          )}
        </div>
        <div className="group">
          <button
            aria-label="上一处需复听"
            title="上一处需复听"
            disabled={!issues.length}
            onClick={() => jump(false)}
          >
            <SkipBack />
          </button>
          <button
            aria-label="下一处需复听"
            title="下一处需复听"
            disabled={!issues.length}
            onClick={() => jump(true)}
          >
            复听 {issues.length} 处<SkipForward />
          </button>
        </div>
      </div>
      <div
        className="rv-sheet"
        ref={viewer}
        onScroll={(e) => setScrollPage(Math.floor(e.currentTarget.scrollTop / 480))}
      >
        <Sheet
          url={'/api/file?' + query}
          track={c.track}
          scale={0.97}
          chords={false}
          silent
          profile={StaveProfile.Tab}
          excerpt={extent}
          onError={setError}
          onLayout={(api) => setLayout({ api })}
          onSelect={(selection) => {
            const matches = entries.get(key(selection))
            if (matches) {
              const ms = time(occurrence(matches.events))
              if (ms != null) listen(ms)
            }
          }}
        />
        {active && (
          <div
            className="rv-pointer"
            style={{
              top: active.barY - 4,
              height: active.barHeight + 8,
              left: active.left - 3,
              width: active.width + 6,
            }}
          />
        )}
        {visible.map(([id, { head, events }]) => {
          const e = occurrence(events)
          const ms = time(e)
          const timing = e.status === 'hit' && e.onTime === false
          const y = head.top + head.height / 2 < head.barY + head.barHeight / 2 ? head.height + 1 : -16
          const title = detail(e)
          return (
            <button
              key={id}
              type="button"
              disabled={ms == null}
              title={title}
              aria-label={title}
              aria-current={e === current ? 'true' : undefined}
              className={'rv-head rv-' + (timing ? 'time' : e.status)}
              style={{ left: head.left, top: head.top, width: head.width, height: head.height }}
              onClick={() => listen(ms!)}
            >
              <span style={{ top: y }}>{timing ? '↔' : symbols[e.status]}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
