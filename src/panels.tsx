import { useState } from 'react'
import type { model } from '@coderline/alphatab'
import { defaults, settings, type Options, type Report } from './optimizer'
import type { compare, Edit } from './score'
import type { Selection } from './player'
export type Diff = ReturnType<typeof compare>
export function Parameters({ submit }: { submit: (o: Options, all: boolean) => void }) {
  const [o, setO] = useState(defaults)
  const [all, setAll] = useState(false)
  const labels = {
    min: '最低品',
    max: '最高品',
    span: '舒适跨度',
    target: '目标把位',
    open: '优先空弦',
    avoidHigh: '避免高把位',
    keep: '尽量保留原弦',
  }
  const weights = {
    shift: '换把',
    cross: '换弦',
    skip: '跳弦',
    stretch: '跨度',
    speed: '速度',
    timbre: '音色',
    openWeight: '空弦',
    change: '改动',
  }
  return (
    <>
      <label>
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{' '}
        同时优化所有识别出的电吉他轨
      </label>
      <p>
        难度{' '}
        <select
          value={o.difficulty}
          onChange={(e) =>
            setO({ ...settings({ difficulty: e.target.value }), role: o.role, style: o.style })
          }
        >
          <option value="beginner">初级</option>
          <option value="intermediate">中级</option>
          <option value="advanced">高级</option>
        </select>{' '}
        <select aria-label="声部" value={o.role} onChange={(e) => setO({ ...o, role: e.target.value })}>
          <option value="auto">自动声部</option>
          <option value="lead">主音吉他</option>
          <option value="rhythm">节奏吉他</option>
        </select>{' '}
        <select aria-label="曲风" value={o.style} onChange={(e) => setO({ ...o, style: e.target.value })}>
          <option value="j-pop">J-Pop</option>
          <option value="j-rock">J-Rock</option>
          <option value="anime-rock">Anime Rock</option>
        </select>
      </p>
      <div className="params">
        {Object.entries(labels).map(([k, label]) => {
          const v = o[k as keyof typeof labels]
          return (
            <label key={k}>
              {label}
              {typeof v === 'boolean' ? (
                <input
                  type="checkbox"
                  checked={v}
                  onChange={(e) => setO({ ...o, [k]: e.target.checked })}
                />
              ) : (
                <input
                  type="number"
                  min="0"
                  value={v}
                  onChange={(e) => setO({ ...o, [k]: +e.target.value })}
                />
              )}
            </label>
          )
        })}
      </div>
      <details>
        <summary>演奏成本权重</summary>
        <div className="params">
          {Object.entries(weights).map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                type="number"
                min={0}
                max={100}
                step={0.1}
                value={o[k as keyof typeof weights]}
                onChange={(e) => setO({ ...o, [k]: +e.target.value })}
              />
            </label>
          ))}
        </div>
      </details>
      <p>
        跨度 3 品表示左手覆盖相邻四品。连续扫弦整段处理，选区内重复的 riff
        共用指法。保留原有技巧，验证通过后保存新版本。
      </p>
      <button className="primary" onClick={() => submit(o, all)}>
        优化并保存
      </button>
    </>
  )
}

function Guide({ report, jump }: { report: Report; jump: (bar: number) => void }) {
  const rows = report.guide
  const [only, setOnly] = useState(report.changed > 0)
  const [selected, setSelected] = useState(0)
  const items = only ? rows.filter((x) => x.moved) : rows
  const bars = [...new Set(items.map((x) => x.bar))].sort((a, b) => a - b)
  const bar = bars.includes(selected) ? selected : bars[0]
  const label = (p: (typeof rows)[number]['after']) => p.string + ' 弦 ' + p.fret + ' 品'
  const finger = (p: (typeof rows)[number]['after']) =>
    p.fret === 0
      ? '空弦'
      : p.finger === null
        ? '保留原奏法'
        : ['拇指', '食指', '中指', '无名指', '小指'][p.finger]
  return (
    <details>
      <summary>左手指法与修改理由 · {rows.length} 音</summary>
      <div className="metric">
        <label>
          <input
            type="checkbox"
            checked={only}
            disabled={!report.changed}
            onChange={(e) => setOnly(e.target.checked)}
          />
          只看改动
        </label>
        <select aria-label="指法小节" value={bar} onChange={(e) => setSelected(+e.target.value)}>
          {bars.map((n) => (
            <option key={n} value={n}>
              第 {n} 小节
            </option>
          ))}
        </select>
        <button onClick={() => jump(bar)}>跳转到谱面</button>
      </div>
      <p>弦号 1 为最低音弦。指号为练习建议，保留谱中已有标注。</p>
      {items
        .filter((x) => x.bar === bar)
        .map((x, i) => (
          <div key={i} className="hand-row">
            <span>
              拍位 {x.beat + 1} · {x.bpm} BPM {x.phrase}
            </span>
            <strong>
              {x.moved && label(x.before) + ' · ' + finger(x.before) + ' → '}
              {label(x.after)} · {finger(x.after)}
              {x.after.finger != null && ' · 第 ' + x.after.position + ' 把位'}
            </strong>
            {x.reason && <span>{x.reason}</span>}
          </div>
        ))}
    </details>
  )
}
export function Summary({ report: r, jump }: { report: Report; jump: (n: number) => void }) {
  const legacy = r.before.maxChordSpan === undefined
  const names = {
    ...(r.before.difficultyScore !== undefined && {
      difficultyScore: '估算难度（满分 100）',
      skipCost: '跳弦成本',
    }),
    shift: legacy ? '按弦中心移动' : '预计换把距离（品）',
    cross: '换弦距离',
    averageSpan: legacy ? '平均和弦跨度' : '平均乐句跨度（品）',
    maxSpan: legacy ? '最大和弦跨度' : '最大乐句跨度（品）',
    ...(!legacy && { maxChordSpan: '最大和弦跨度（品）' }),
    cost: '综合成本',
  }
  return (
    <>
      <h3>
        音轨 {r.range.track} · 第 {r.range.from}–{r.range.to} 小节 · 修改 {r.changed} 音
      </h3>
      <p>已验证音高、和弦、节奏、技巧与 MIDI 事件</p>
      {Object.entries(names).map(([k, v]) => (
        <div className="metric" key={k}>
          {v}
          <span className="space" />
          {r.before[k as keyof typeof names]} → {r.after[k as keyof typeof names]}
        </div>
      ))}
      <p>
        {legacy
          ? '旧版报告仅计算同时按弦的跨度。'
          : '乐句跨度统计选区内最近最多 8 个拍位的按弦品差，含保留的技巧。空弦不占品位。'}
        点击下方位置可跳转。
      </p>
      {!!r.patterns?.length && (
        <details>
          <summary>连续扫弦与重复 riff · {r.patterns.length} 组</summary>
          <p>按首个小节排序。受技巧或选区限制时保留原位。</p>
          {[...r.patterns]
            .sort((a, b) => a.starts[0].bar - b.starts[0].bar)
            .map((g, i) => (
              <div className="hand-row" key={i}>
                <strong>
                  {g.kind === 'riff' ? '重复 riff' : '连续扫弦'} · {g.length} 个拍位 ·{' '}
                  {g.status === 'shared'
                    ? '统一指法'
                    : g.status === 'kept'
                      ? '整段保留'
                      : '限制冲突，保留原位'}
                </strong>
                <div>
                  {g.starts.map((a, j) => (
                    <button key={j} onClick={() => jump(a.bar)}>
                      第 {a.bar} 小节{a.beat ? ' · 拍位 ' + (a.beat + 1) : ''}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </details>
      )}
      {!!r.guide?.length && <Guide report={r} jump={jump} />}
      {[r.warnings, r.skipped].map((group, i) => (
        <details key={i}>
          <summary>
            {i ? '保留原指法' : '建议检查'} · {group.length}
          </summary>
          {group.map((x, j) => (
            <button className="item" key={j} onClick={() => jump(x.bar)}>
              第 {x.bar} 小节 · 拍位 {x.beat + 1}　{x.reason}
            </button>
          ))}
        </details>
      ))}
    </>
  )
}
export function Changes({
  diff,
  baseline,
  jump,
}: {
  diff: Diff
  baseline: string
  jump: (track: number, n: number) => void
}) {
  const fmt = (x: number[] | null) => (x ? x[0] + ' 弦 ' + x[1] + ' 品' : '空')
  return (
    <>
      <p>
        与{baseline}
        {diff.valid ? '的音高、节奏、技巧及 MIDI 事件一致' : '存在音乐内容差异'} · {diff.changes.length}{' '}
        个音符变化
      </p>
      {diff.errors.map((x) => (
        <div key={x}>{x}</div>
      ))}
      {diff.rhythmChanges.map((c, i) => (
        <button key={i} className="item" onClick={() => jump(c.track, c.bar)}>
          T{c.track} · 第 {c.bar} 小节 · 拍位 {c.beat + 1} <span className="space" />
          {c.before} → {c.after} ticks
        </button>
      ))}
      {diff.changes.map((c, i) => (
        <button key={i} className="item" onClick={() => jump(c.track, c.bar)}>
          T{c.track} · 第 {c.bar} 小节 · 拍位 {c.beat + 1} <span className="space" />
          {fmt(c.before)} → {fmt(c.after)}
        </button>
      ))}
    </>
  )
}
export function Editor({
  b,
  selection: s,
  save,
}: {
  b: model.Beat
  selection: Selection
  save: (e: Edit) => void
}) {
  const n = b.notes[s.note]
  const [string, setString] = useState(n?.string ?? 1),
    [fret, setFret] = useState(n?.fret ?? 0),
    [duration, setDuration] = useState(b.duration)
  return (
    <>
      <p>
        第 {s.bar} 小节 · 声部 {s.voice + 1} · 拍位 {s.beat + 1}{' '}
        {n ? ' · MIDI ' + n.realValue : ' · 休止符'}
      </p>
      <div className="row">
        弦号
        <input
          aria-label="弦号"
          type="number"
          min="1"
          value={string}
          onChange={(e) => setString(+e.target.value)}
        />
        品位
        <input
          aria-label="品位"
          type="number"
          min="0"
          value={fret}
          onChange={(e) => setFret(+e.target.value)}
        />
      </div>
      <p>1 为最低音弦。手动编辑可以改变音乐内容，操作各自生成一个新版本。</p>
      <div className="row">
        <button disabled={!n} className="primary" onClick={() => save({ ...s, op: 'move', string, fret })}>
          修改弦品
        </button>
        <button onClick={() => save({ ...s, op: 'add', string, fret })}>添加音符</button>
        <button disabled={!n} onClick={() => save({ ...s, op: 'delete' })}>
          删除音符
        </button>
      </div>
      <p />
      <div className="row">
        时值
        <select value={duration} onChange={(e) => setDuration(+e.target.value)}>
          {[1, 2, 4, 8, 16, 32, 64, 128].map((n) => (
            <option value={n} key={n}>
              1/{n}
            </option>
          ))}
        </select>
        <button onClick={() => save({ ...s, op: 'duration', duration })}>应用到整个拍位</button>
      </div>
    </>
  )
}
