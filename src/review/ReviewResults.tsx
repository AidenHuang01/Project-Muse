import { useState, useMemo } from 'react'
import { Play, Repeat, X } from '@phosphor-icons/react'
import type { Comparison, Review } from './index'
import type { Listen } from './ReviewTransport'
import type { FigureLoop } from './api'

const section = (a: number, b: number) => (a === b ? '第 ' + a + ' 小节' : '第 ' + a + '–' + b + ' 小节')
const seconds = (n: number) => (n / 1000).toFixed(2) + ' s'
const sign = (n?: number, unit = '') => (n == null ? '—' : (n > 0 ? '+' : '') + Math.round(n) + unit)
const pass = (n: number, c: Comparison) => (c.passes > 1 ? '第 ' + n + ' 段 · ' : '')
const labels = { hit: '命中', missed: '未检出', wrong: '音高偏差', uncertain: '待核对' }
type DetailProps = { c: Comparison; listen: Listen }
type Practice = (from: number, to: number, bpm?: number, figure?: FigureLoop) => void

function LoopLink({
  from,
  to,
  bpm,
  practice,
  figure,
}: {
  from?: number
  to?: number
  bpm?: number
  practice?: Practice
  figure?: FigureLoop
}) {
  if (!from || !to || from > to) return null
  const title = (figure ? '循环练习音型' : '循环练习') + section(from, to)
  return (
    <button
      className="rv-loop"
      disabled={!practice}
      onClick={() => practice?.(from, to, bpm, figure)}
      title={practice ? title + '，回到参考谱待命' : '设置已改，请先重新分析'}
      aria-label={title}
    >
      <Repeat />
      {figure ? '练音型' : from === to ? '练这小节' : '练这段'}
      {bpm ? ' · ' + Math.round(bpm) + ' BPM' : ''}
    </button>
  )
}

function Stat({
  label,
  value,
  unit,
  hint,
}: {
  label: string
  value?: number
  unit?: string
  hint?: string
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>
        {value ?? '—'}
        {value != null && unit && <em>{unit}</em>}
      </strong>
      <span>{hint}</span>
    </div>
  )
}
function Activity({ activity: a, listen }: { activity: Review['activity']; listen: Listen }) {
  return (
    <>
      <div className="rv-stats">
        <Stat label="检测起音" value={a.attacks} unit="个" />
        <Stat label="平均密度" value={a.notesPerSecond} unit="音/秒" />
        <Stat label="起音间隔中位数" value={a.medianIntervalMs} unit="ms" />
        {a.subdivision ? (
          <Stat label={'假设每拍 ' + a.subdivision + ' 音'} value={a.conditionalBpm} unit="BPM" />
        ) : (
          <Stat label="最快四个间隔" value={a.fastest?.notesPerSecond} unit="音/秒" />
        )}
      </div>
      {a.fastest && (
        <button className="rv-preview" onClick={() => listen(a.fastest!.startMs)}>
          <Play weight="fill" />
          回听最快片段 · {seconds(a.fastest.startMs)} · {a.fastest.notesPerSecond} 音/秒
        </button>
      )}
      <p className="rv-note">
        仅凭起音间隔无法确定拍速。连续等分音可在左侧设定每拍几个音，再估算 BPM。选取参考谱可对照每个音。
      </p>
    </>
  )
}

function Figures({ c, listen, practice }: DetailProps & { practice?: Practice }) {
  return c.figures.map((f, i) => (
    <div className="rv-figure" key={i}>
      <div className="rv-row">
        <button className="rv-preview" onClick={() => listen(f.startMs - 90)}>
          <Play weight="fill" />
          {pass(f.pass, c)}
          {section(f.bar, f.toBar)}
        </button>
        <span>
          {f.count} 组 × {f.slots.length} 音
        </span>
        <strong>{f.bpm} BPM</strong>
        {f.firstBpm && f.lastBpm ? (
          <span>
            前后段 {f.firstBpm} → {f.lastBpm}
          </span>
        ) : null}
        <LoopLink
          from={f.bar}
          to={f.toBar}
          bpm={f.bpm}
          practice={practice}
          figure={
            f.startTick != null && f.endTick != null
              ? { startTick: f.startTick, endTick: f.endTick, count: f.count, beat: f.beat }
              : undefined
          }
        />
      </div>
      <div className="rv-slots">
        {f.slots.map((slot, j) => (
          <div
            key={j}
            title={slot.medianDb != null ? '起音电平中位数 ' + slot.medianDb + ' dBFS' : undefined}
          >
            <span>{j + 1}</span>
            <strong>
              {slot.target} {slot.articulation}
            </strong>
            <span className={slot.hits * 2 < f.count ? 'rv-issue' : ''}>
              {slot.hits}/{f.count}
            </span>
          </div>
        ))}
      </div>
    </div>
  ))
}

type Focus = { bar: number; pass: number }
function SpeedChart({
  c,
  listen,
  focus,
  select,
}: { focus?: Focus; select: (f?: Focus) => void } & DetailProps) {
  const [beat, byBeat] = useState(false)
  const items = beat ? c.beats : c.bars
  const peak = items.reduce((p, b) => Math.max(p, b.bpm ?? 0), 1)
  return (
    <div className="rv-chart">
      <div className="rv-row">
        <strong>
          速度变化 <span>· BPM</span>
        </strong>
        <span>点柱形回听并查看该小节</span>
        <div className="group">
          <button aria-pressed={!beat} className={!beat ? 'chosen' : ''} onClick={() => byBeat(false)}>
            小节
          </button>
          <button
            aria-pressed={beat}
            className={beat ? 'chosen' : ''}
            onClick={() => byBeat(true)}
            disabled={!c.beats.length}
          >
            逐拍
          </button>
        </div>
      </div>
      <div className="rv-bars">
        {items.map((b, i) => {
          const label =
            pass(b.pass, c) + section(b.bar, b.bar) + ('beat' in b ? ' 第 ' + b.beat + ' 拍' : '')
          return (
            <button
              key={i}
              title={label + (b.bpm ? ' · ' + b.bpm + ' BPM' : ' · 起音不足')}
              aria-label={'回听' + label}
              aria-pressed={b.bar === focus?.bar && b.pass === focus.pass}
              onClick={() => {
                select(b)
                if (b.startMs !== undefined) listen(b.startMs - 100)
              }}
            >
              {b.bpm ?? '—'}
              <i style={{ height: Math.max(1, (35 * (b.bpm ?? 0)) / peak) }} />
              <span>
                {c.passes > 1 ? b.pass + ' / ' : ''}
                {b.bar}
                {'beat' in b ? '.' + b.beat : ''}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function EventList({ c, listen, focus, clear }: { focus?: Focus; clear: () => void } & DetailProps) {
  const [filter, setFilter] = useState('全部')
  const [page, setPage] = useState(0)
  const extra = filter === '未配对'
  const eligible = c.events.filter((e) => !focus || (e.bar === focus.bar && e.pass === focus.pass))
  const flagged = eligible.filter((e) => e.status !== 'hit' || e.onTime === false)
  const events = filter === '全部' ? eligible : flagged
  const size = 50
  const pages = Math.ceil((extra ? c.extra : events).length / size)
  function play(ms?: number) {
    return (
      <button disabled={ms == null} onClick={() => listen(ms! - 150)}>
        {ms == null ? (
          '—'
        ) : (
          <>
            <Play weight="fill" />
            {(ms / 1000).toFixed(2)}
          </>
        )}
      </button>
    )
  }
  return (
    <div className="rv-log">
      <div className="rv-row">
        <strong>逐音核对</strong>
        {focus && (
          <button className="rv-preview" onClick={clear}>
            {pass(focus.pass, c)}
            {section(focus.bar, focus.bar)}
            <X />
          </button>
        )}
        <div className="group">
          {['全部', '需要复听', ...(!focus ? ['未配对'] : [])].map((name, i) => (
            <button
              key={name}
              className={filter === name ? 'chosen' : ''}
              aria-pressed={filter === name}
              onClick={() => {
                setFilter(name)
                setPage(0)
              }}
            >
              {name} {[eligible, flagged, c.extra][i].length}
            </button>
          ))}
        </div>
      </div>
      <div className="rv-table" key={page + '-' + filter}>
        {extra ? (
          <table>
            <thead>
              <tr>
                <th>回听 (秒)</th>
                <th>遍次</th>
                <th>检测音高</th>
                <th>时长 (ms)</th>
              </tr>
            </thead>
            <tbody>
              {c.extra.slice(page * size, (page + 1) * size).map((e, i) => (
                <tr key={i}>
                  <td>{play(e.ms)}</td>
                  <td>{e.pass}</td>
                  <td>{e.name}</td>
                  <td>{e.durationMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table>
            <thead>
              <tr>
                <th>回听 (秒)</th>
                <th>小节 · 拍</th>
                <th>谱面</th>
                <th>弦 / 品</th>
                <th>检测</th>
                <th>偏差 (ms)</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              {events.slice(page * size, (page + 1) * size).map((e, i) => (
                <tr key={i}>
                  <td>{play(e.heardMs ?? e.expectedMs)}</td>
                  <td>
                    {pass(e.pass, c)}
                    {e.bar} · {+e.beat.toFixed(2)}
                  </td>
                  <td>
                    {e.target} {e.articulation}
                  </td>
                  <td>
                    {e.string} / {e.fret}
                  </td>
                  <td title={e.cents != null ? '音高偏差 ' + sign(e.cents, ' 音分') : undefined}>
                    {e.heard ?? '—'}
                  </td>
                  <td className={e.onTime === false ? 'rv-issue' : ''}>{sign(e.offsetMs)}</td>
                  <td title={e.reason} className={e.status !== 'hit' ? 'rv-issue' : ''}>
                    {e.reason ?? labels[e.status]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!pages && <p className="rv-note">此项没有记录。</p>}
      </div>
      {pages > 1 && (
        <div className="take-pages">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          {page + 1} / {pages}
          <button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </div>
      )}
      <p className="rv-note">
        {extra
          ? '未配对的起音也可能来自杂音或同一拨弦的重复检测。'
          : '1 弦最细，拍位按四分音符计。负值表示偏早，正值表示偏晚。未检出可能是弱音或连奏，请回听确认。'}
      </p>
    </div>
  )
}

type Segment = Comparison['segments'][number]

function bySegment(c: Comparison | undefined, segment?: Segment): Comparison | undefined {
  if (!c || !segment) return c
  const matches = ({ pass }: { pass: number }) => pass === segment.pass
  const events = c.events.filter(matches)
  return {
    ...c,
    ...segment,
    passes: 1,
    segments: [segment],
    events,
    matchedNotes: events.filter((e) => e.heardMs !== undefined).length,
    bars: c.bars.filter(matches),
    beats: c.beats.filter(matches),
    figures: c.figures.filter(matches),
    extra: c.extra.filter(matches),
  }
}

function SegmentTable({
  segments,
  current,
  select,
}: {
  segments: Segment[]
  current?: Segment
  select: (s?: Segment) => void
}) {
  const full = segments.filter((s) => s.complete === true).length
  return (
    <div className="rv-segments">
      <div className="rv-row">
        <strong>分段对比</strong>
        <span>{full ? '完整循环 ' + full + ' 次 · ' : ''}点时间回听并筛选该段</span>
        <button aria-pressed={!current} className={!current ? 'chosen' : ''} onClick={() => select()}>
          全部分段
        </button>
      </div>
      <div className="rv-table">
        <table>
          <thead>
            <tr>
              <th>段</th>
              <th>回听 (秒)</th>
              <th>范围</th>
              <th>BPM</th>
              <th>命中</th>
              <th>偏差 (ms)</th>
              <th>未配对</th>
            </tr>
          </thead>
          <tbody>
            {segments.map((s) => (
              <tr key={s.pass} className={current?.pass === s.pass ? 'rv-current' : ''}>
                <td>{s.pass}</td>
                <td>
                  <button
                    aria-label={'回听第 ' + s.pass + ' 段'}
                    aria-pressed={current?.pass === s.pass}
                    onClick={() => select(s)}
                  >
                    <Play weight="fill" />
                    {(s.startMs / 1000).toFixed(2)}
                  </button>
                </td>
                <td className={s.complete === false ? 'rv-issue' : ''}>
                  {s.complete === true
                    ? '完整循环'
                    : s.complete === false
                      ? '部分循环'
                      : section(s.from, s.to)}
                </td>
                <td>{s.bpm ?? '—'}</td>
                <td>
                  {s.hits}/{s.targets} · {s.hitRate}%
                </td>
                <td>{s.medianAbsMs ?? '—'}</td>
                <td>{s.extraCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function ReviewResults({
  report: r,
  listen,
  practice,
}: {
  report: Review
  listen: Listen
  practice?: Practice
}) {
  const [segment, setSegment] = useState<Segment>()
  const c = useMemo(() => bySegment(r.comparison, segment), [r.comparison, segment])
  const segments = r.comparison?.segments ?? []
  const window = segment ?? r.window
  const [focus, select] = useState<Focus>()
  const selected = focus && c?.bars.find((b) => b.bar === focus.bar && b.pass === focus.pass)
  return (
    <>
      <div className="rv-context">
        {seconds(window.startMs)} – {seconds(window.endMs)}
        {c?.reliable && c.from && c.to && (
          <>
            {' '}
            · {section(c.from, c.to)} ·{' '}
            {c.mode === 'playback'
              ? '跟谱时钟 · ' + (segment ? '第 ' + segment.pass + ' 段' : c.passes + ' 段')
              : '自由演奏 · ' + (c.located ? '自动定位' : '指定小节')}
            <LoopLink from={c.from} to={c.to} bpm={c.bpm} practice={practice} />
          </>
        )}
      </div>
      {c?.reliable ? (
        <div className="rv-stats">
          <Stat
            label={
              c.passes > 1
                ? segments.some((s) => s.complete && s.bpm)
                  ? '完整循环中位速度'
                  : '分段中位速度'
                : '估算速度'
            }
            value={c.bpm}
            unit="BPM"
            hint={c.anchors + ' 个定位音'}
          />
          <Stat label="单音命中率" value={c.hitRate} unit="%" hint={c.hits + ' / ' + c.targets + ' 个音'} />
          <Stat
            label="起音偏差中位数"
            value={c.medianAbsMs}
            unit="ms"
            hint={c.mode === 'free' ? '相对局部节拍' : '设备补偿 ' + c.latencyMs + ' ms'}
          />
          <Stat
            label="未检出"
            value={c.missed}
            unit="个"
            hint={'偏差 ' + c.wrong + ' · 待核对 ' + c.uncertain}
          />
        </div>
      ) : (
        <Activity activity={r.activity} listen={listen} />
      )}
      {r.warnings.length > 0 && <p className="rv-note">{r.warnings.join(' ')}</p>}
      {c?.reliable && (
        <>
          {segments.length > 1 && (
            <SegmentTable
              segments={segments}
              current={segment}
              select={(s) => {
                select(undefined)
                setSegment(s)
                if (s) listen(s.startMs)
              }}
            />
          )}
          {!segments.length || segments.length <= 4 || segment ? (
            <Figures c={c} listen={listen} practice={practice} />
          ) : (
            <p className="rv-note">选择一段查看该段的重复音型。</p>
          )}
          <SpeedChart c={c} listen={listen} focus={focus} select={select} />
          {selected && (
            <div className="rv-row rv-focus">
              <span>
                {pass(selected.pass, c)}
                {section(selected.bar, selected.bar)} · 命中 {selected.hits}/{selected.targets}
              </span>
              <LoopLink from={selected.bar} to={selected.bar} bpm={selected.bpm} practice={practice} />
            </div>
          )}
          <EventList
            key={focus ? focus.pass + '-' + focus.bar : 'all-' + segment?.pass}
            c={c}
            listen={listen}
            focus={focus}
            clear={() => select(undefined)}
          />
        </>
      )}
    </>
  )
}
