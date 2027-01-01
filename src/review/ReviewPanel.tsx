import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import {
  ChartLineUp,
  DownloadSimple,
  MusicNotes,
  WarningCircle,
  LinkSimple,
  Check,
} from '@phosphor-icons/react'
import { reviewUrl, type ReviewLink } from './link'
import type { Song } from '../library'
import type { SavedReview, ScoreMeta, Rehearsal } from './api'
import type { NoteFile, ReviewOptions } from './index'
import { ReviewTransport } from './ReviewTransport'
import { ReviewResults } from './ReviewResults'
import { ReviewScore } from './ReviewScore'
import './review.css'

async function request<T>(url: string, opts: RequestInit = {}): Promise<T> {
  const response = await fetch('/api/' + url, opts)
  const value = await response.json()
  if (!response.ok) throw Error(value.error || '读取失败')
  return value
}
function versionQuery(song: Song, file: Song['versions'][number]) {
  return new URLSearchParams({ id: song.id, file: file.name, v: String(file.time) }).toString()
}
const stamp = (n: string) => new Date(Number(n.split('-')[0])).toLocaleString('zh-CN', { hour12: false })
function recordingScore(catalog: Song[], ref: NoteFile['reference']) {
  if (!ref) return
  if (ref.songId) return catalog.find((s) => s.id === ref.songId)
  const same = catalog.filter((s) => s.title === ref.title)
  if (same.length === 1) return same[0]
}
function Seconds({
  label,
  ms,
  duration,
  change,
}: {
  label: string
  ms: number
  duration: number
  change: (n: number) => void
}) {
  const [value, setValue] = useState(String(ms / 1000))
  useEffect(() => {
    setValue(String(ms / 1000))
  }, [ms])
  return (
    <input
      type="number"
      aria-label={label}
      min={0}
      max={duration / 1000}
      step=".001"
      required
      value={value}
      onChange={(e) => {
        setValue(e.target.value)
        if (e.target.validity.valid) change(Math.round(e.target.valueAsNumber * 1000))
      }}
      onBlur={() => setValue(String(ms / 1000))}
    />
  )
}

export const ReviewPanel = memo(function ReviewPanel({
  data,
  audio,
  link,
  rehearse,
}: {
  data: NoteFile
  link?: ReviewLink
  rehearse: (r: Rehearsal) => void
  audio: RefObject<HTMLAudioElement | null>
}) {
  const ref = data.reference
  const base = 'review?take=' + data.id
  const [songs, setSongs] = useState<Song[]>([])
  const [id, setId] = useState('')
  const [version, setVersion] = useState('')
  const [meta, setMeta] = useState<ScoreMeta>()
  const [options, setOptions] = useState<ReviewOptions>({})
  const [peaks, setPeaks] = useState<number[]>([])
  const [history, setHistory] = useState<string[]>([])
  const [report, setReport] = useState<SavedReview>()
  const [scoreView, showScore] = useState(false)
  const [busy, setBusy] = useState('读取录音…')
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manualLink, setManualLink] = useState('')
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(id)
  }, [copied])
  async function copyLink() {
    if (!report || !audio.current) return
    const url = reviewUrl({
      take: data.id,
      name: report.name,
      score: scoreView,
      ms: Math.round(audio.current.currentTime * 1000),
    })
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setManualLink('')
    } catch {
      setManualLink(url)
    }
  }
  const mounted = useRef(false)
  const song = songs.find((s) => s.id === id)
  const file = song?.versions.find((v) => v.name === version)
  const query = song && file ? versionQuery(song, file) : ''
  const recorded = recordingScore(songs, ref)
  const hasClock = (ref?.positions?.filter((p) => p.playing).length ?? 0) >= 2
  const canFollow =
    hasClock &&
    recorded?.id === id &&
    (!ref?.version || ref.version === version) &&
    (!ref?.modified || ref.modified === file?.time)
  const start = options.startMs ?? 0,
    end = options.endMs ?? data.durationMs
  function update(changes: ReviewOptions) {
    setOptions((prev) => ({ ...prev, ...changes }))
    setChanged(true)
    setError('')
  }
  function range(startMs: number, endMs: number) {
    if (!busy) update({ startMs, endMs })
  }
  function select(s: Song | undefined, v?: string) {
    const name = s?.versions.find((f) => f.name === v)?.name ?? s?.versions.at(-1)?.name ?? ''
    setId(s?.id ?? '')
    setVersion(name)
    if (id !== s?.id || name !== version) setMeta(undefined)
  }
  async function load(name: string, catalog = songs, initial?: ReviewLink) {
    setBusy('读取复盘…')
    setError('')
    try {
      const saved = await request<SavedReview>(base + '&name=' + encodeURIComponent(name))
      if (!mounted.current) return
      if (saved.take !== data.id || saved.name !== name) throw Error('复盘报告与录音不匹配')
      const source = saved.reference
      const entry = catalog.find((s) => s.id === source?.songId)
      select(entry, source?.version)
      setReport(saved)
      showScore(!!initial?.score && !!saved.reference && !!saved.comparison?.reliable)
      if (initial && audio.current) {
        audio.current.pause()
        audio.current.currentTime = Math.min(initial.ms, data.durationMs) / 1000
      }
      setManualLink('')
      setOptions(saved.options)
      setChanged(false)
      if (source && !entry?.versions.some((f) => f.name === source.version && f.time === source.modified)) {
        setChanged(true)
        setError('报告对应的谱面版本已更改或移除，请重新选择。')
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }
  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    const opts = { signal: controller.signal }
    Promise.all([
      request<Song[]>('songs', opts),
      request<string[]>(base, opts),
      request<number[]>(base + '&wave=1', opts),
    ])
      .then(([catalog, names, peaks]) => {
        if (controller.signal.aborted) return
        setSongs(catalog)
        setHistory(names)
        setPeaks(peaks)
        if (link && !names.includes(link.name)) {
          setError('此链接指向的报告已移除。可从历史报告中选择其他版本，或重新分析。')
        } else if (names.length) return load(link?.name ?? names[0], catalog, link)
        const s = recordingScore(catalog, ref)
        select(s, ref?.version)
        setOptions(s ? { track: ref?.track, ...ref?.range } : {})
        setBusy('')
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(String(e))
          setBusy('')
        }
      })
    return () => {
      mounted.current = false
      controller.abort()
    }
  }, [base, ref, link])
  useEffect(() => {
    if (!query) return
    const control = new AbortController()
    request<ScoreMeta>('review?' + query, { signal: control.signal })
      .then((value) => {
        if (!control.signal.aborted) setMeta(value)
      })
      .catch((e) => {
        if (!control.signal.aborted) setError(String(e))
      })
    return () => control.abort()
  }, [query])
  const track = meta?.tracks.find((t) => t.index === options.track) ?? meta?.tracks[0]
  const mode = canFollow ? (options.mode ?? 'auto') : 'free'
  const playback = canFollow && mode !== 'free'
  async function run() {
    const config: ReviewOptions = { startMs: start, endMs: end }
    if (query) {
      config.track = track?.index
      config.mode = mode
      if (options.from !== undefined || options.to !== undefined) {
        config.from = options.from ?? 1
        config.to = options.to ?? meta?.bars
      }
      if (playback) config.latencyMs = options.latencyMs ?? 0
    } else config.subdivision = options.subdivision
    setBusy('分析中…')
    setError('')
    try {
      const result = await request<SavedReview>(base + (query ? '&' + query : ''), {
        method: 'POST',
        headers: { 'x-muse': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      })
      if (!mounted.current) return
      setReport(result)
      setManualLink('')
      showScore(false)
      setHistory((prev) => [result.name, ...prev])
      setChanged(false)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }
  async function practice(from: number, to: number, bpm?: number, figure?: Rehearsal['figure']) {
    const source = report?.reference,
      c = report?.comparison
    if (!source || !c?.reliable || busy || changed) return
    setBusy('正在打开乐谱…')
    try {
      // The original version may have been replaced externally since this dialog opened.
      const score = await request<ScoreMeta>(
        'review?' +
          new URLSearchParams({ id: source.songId, file: source.version, v: String(source.modified) }),
      )
      if (!mounted.current) return
      if (!score.tracks.some((t) => t.index === c.track) || from < 1 || to > score.bars || from > to)
        throw Error('无法定位复盘对应的小节和音轨')
      audio.current?.pause()
      rehearse({ source, track: c.track, from, to, bpm, figure })
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }
  function listen(ms: number) {
    const el = audio.current!
    el.currentTime = Math.max(0, Math.min(ms, data.durationMs - 10)) / 1000
    void el.play().catch((e) => {
      if (e.name !== 'AbortError') setError('无法回放，请检查 WAV 文件')
    })
  }
  return (
    <div className="rv-panel">
      <ReviewTransport
        peaks={peaks}
        audio={audio}
        start={start}
        end={end}
        duration={data.durationMs}
        range={range}
        listen={listen}
      />
      <div className="rv-layout">
        <form
          className="rv-settings"
          onSubmit={(e) => {
            e.preventDefault()
            void run()
          }}
        >
          <fieldset disabled={!!busy}>
            <label>
              参考乐谱
              <select
                value={id}
                onChange={(e) => {
                  const next = songs.find((s) => s.id === e.target.value)
                  select(next, next?.id === recorded?.id ? ref?.version : undefined)
                  update({
                    track: next?.id === recorded?.id ? ref?.track : undefined,
                    from: undefined,
                    to: undefined,
                    mode: 'auto',
                    latencyMs: 0,
                  })
                }}
              >
                <option value="">仅分析录音</option>
                {songs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
            {song ? (
              <>
                {song.versions.length > 1 && (
                  <label>
                    谱面版本
                    <select
                      value={version}
                      onChange={(e) => {
                        select(song, e.target.value)
                        update({ mode: 'auto' })
                      }}
                    >
                      {song.versions.map((v, i) => (
                        <option key={v.name} value={v.name}>
                          {i ? v.name : '原始文件'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  对照音轨
                  <select value={track?.index ?? ''} onChange={(e) => update({ track: +e.target.value })}>
                    {meta?.tracks.map((t) => (
                      <option key={t.index} value={t.index}>
                        {t.name}
                      </option>
                    ))}
                    {!track && <option value="">{meta ? '无吉他音轨' : '正在读取…'}</option>}
                  </select>
                </label>
                <div>
                  <div className="rv-field">
                    参考小节
                    <button type="button" onClick={() => update({ from: undefined, to: undefined })}>
                      {playback ? '全部播放记录' : '自动定位'}
                    </button>
                  </div>
                  <div className="rv-pair">
                    <input
                      aria-label="复盘起始小节"
                      placeholder="起始"
                      type="number"
                      min={1}
                      max={meta?.bars}
                      value={options.from ?? ''}
                      onChange={(e) => update({ from: e.target.value ? +e.target.value : undefined })}
                    />
                    <span>至</span>
                    <input
                      aria-label="复盘结束小节"
                      placeholder={meta ? String(meta.bars) : '结束'}
                      type="number"
                      min={options.from ?? 1}
                      max={meta?.bars}
                      value={options.to ?? ''}
                      onChange={(e) => update({ to: e.target.value ? +e.target.value : undefined })}
                    />
                  </div>
                </div>
                {canFollow ? (
                  <label>
                    对齐依据
                    <select
                      value={mode}
                      onChange={(e) => update({ mode: e.target.value as ReviewOptions['mode'] })}
                    >
                      <option value="auto">自动识别</option>
                      <option value="playback">播放器时钟</option>
                      <option value="free">自由演奏</option>
                    </select>
                  </label>
                ) : (
                  <span className="rv-hint">自由演奏 · 按音高与间隔定位</span>
                )}
                {playback && (
                  <label>
                    设备延迟 (ms)
                    <input
                      aria-label="设备延迟"
                      type="number"
                      min={-500}
                      max={500}
                      value={options.latencyMs ?? 0}
                      onChange={(e) => update({ latencyMs: +e.target.value })}
                    />
                  </label>
                )}
              </>
            ) : (
              <label>
                等分假设
                <select
                  value={options.subdivision ?? ''}
                  onChange={(e) => update({ subdivision: +e.target.value || undefined })}
                >
                  <option value="">只看起音密度</option>
                  {[1, 2, 3, 4, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      每拍 {n} 个音
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div>
              <div className="rv-field">
                录音范围 (秒)
                <button type="button" onClick={() => range(0, data.durationMs)}>
                  全段
                </button>
              </div>
              <div className="rv-pair">
                <Seconds
                  label="起始秒"
                  ms={start}
                  duration={data.durationMs}
                  change={(n) => range(n, end)}
                />
                <span>至</span>
                <Seconds
                  label="结束秒"
                  ms={end}
                  duration={data.durationMs}
                  change={(n) => range(start, n)}
                />
              </div>
              {end <= start ? (
                <small className="rv-issue">结束时间应晚于起始时间。</small>
              ) : (
                <small>点波形定位，拖动选择片段。</small>
              )}
            </div>
            <button className="primary" type="submit" disabled={!!(song && !track) || end <= start}>
              <ChartLineUp />
              {busy || '分析并保存'}
            </button>
            {history.length > 0 && (
              <label>
                历史报告
                <select
                  aria-label="历史报告"
                  value={report?.name ?? ''}
                  onChange={(e) => void load(e.target.value)}
                >
                  {!report && (
                    <option value="" disabled>
                      选择历史报告
                    </option>
                  )}
                  {history.map((name) => (
                    <option key={name} value={name}>
                      {stamp(name)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
        </form>
        <div className="rv-results" key={report?.name}>
          {error && (
            <div role="alert" className="rec-error">
              <WarningCircle />
              {error}
            </div>
          )}
          {report ? (
            <>
              <div className="rv-heading">
                <strong>
                  {report.reference?.title ?? '自由录音'}
                  {report.comparison
                    ? ' · ' + (report.comparison.trackName || '音轨 ' + (report.comparison.track + 1))
                    : ''}
                </strong>
                <span>{changed ? '设置已改，以下为上次结果' : '已保存到本机'}</span>
                {report.reference && report.comparison?.reliable && (
                  <div className="group">
                    <button
                      aria-pressed={!scoreView}
                      className={scoreView ? '' : 'chosen'}
                      onClick={() => showScore(false)}
                    >
                      统计
                    </button>
                    <button
                      aria-pressed={scoreView}
                      className={scoreView ? 'chosen' : ''}
                      onClick={() => showScore(true)}
                    >
                      谱上回听
                    </button>
                  </div>
                )}
                <a download={report.name} href={'/api/' + base + '&name=' + report.name}>
                  <DownloadSimple />
                  报告 JSON
                </a>
                <button
                  aria-label="复制本机复盘链接"
                  title="复制本机链接，包含当前报告、视图和回听时间"
                  onClick={() => void copyLink()}
                >
                  {copied ? (
                    <>
                      <Check />
                      已复制
                    </>
                  ) : (
                    <LinkSimple />
                  )}
                </button>
              </div>
              {manualLink && (
                <input
                  readOnly
                  autoFocus
                  className="rv-link"
                  aria-label="本机复盘链接"
                  value={manualLink}
                  onFocus={(e) => e.target.select()}
                />
              )}
              {scoreView && report.reference && report.comparison?.reliable ? (
                <ReviewScore report={report} audio={audio} listen={listen} />
              ) : (
                <ReviewResults
                  report={report}
                  listen={listen}
                  practice={changed || busy ? undefined : practice}
                />
              )}
            </>
          ) : (
            <div className="rv-empty">
              <MusicNotes size={34} />
              <strong>{busy || '回听这次演奏'}</strong>
              {!busy && (
                <p>
                  选择实际演奏的曲目和音轨，核对音高与节奏。
                  <br />
                  无伴奏时可留空小节，自动查找对应乐句。
                  <br />
                  转谱网格的 BPM 不参与实测。
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
})
