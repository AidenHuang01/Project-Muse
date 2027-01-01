import { memo, useEffect, useRef, useState } from 'react'
import { Record, Stop, Waveform, X, DownloadSimple, MusicNotesSimple } from '@phosphor-icons/react'
import { capture, takeSettings, type InputSource } from './capture'
import { ReviewPanel } from './review/ReviewPanel'
import { parseReviewLink, type ReviewLink } from './review/link'
import type { NoteFile } from './review'
import type { Rehearsal } from './review/api'
import type { Take, TakeSettings } from './takes'
import type { PlayedNote } from './transcribe'
import type { PracticePlayer } from './WaitPractice'
import './recorder.css'

const url = (id: string, file: string) => '/api/recordings?id=' + id + '&file=' + file
const time = (ms: number) =>
  Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const date = (take: Take) => new Date(take.recordedAt).toLocaleString('zh-CN', { hour12: false })
async function post(body: Blob | string, id = ''): Promise<Take> {
  const r = await fetch('/api/recordings' + (id ? '?id=' + id : ''), {
    method: 'POST',
    headers: { 'x-muse': '1' },
    body,
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}

export function Recorder({
  input,
  player,
  lock,
  openScore,
  rehearse,
}: {
  rehearse: (r: Rehearsal) => void
  input?: InputSource
  player?: PracticePlayer
  lock: (busy: boolean) => void
  openScore: (file: File) => Promise<void>
}) {
  const [tempo, setTempo] = useState('')
  const [stage, setStage] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<{ wav: Blob; settings: TakeSettings }>()
  const [takes, setTakes] = useState<Take[]>([])
  const [showTakes, setShowTakes] = useState(false)
  const [selected, select] = useState('')
  const [link, setLink] = useState<ReviewLink>()
  const requestId = useRef(0)
  const [error, setError] = useState('')
  const stop = useRef<() => void>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const suggested = Math.min(
    300,
    Math.max(30, Math.round((player?.api.score?.tempo || 120) * (player?.api.playbackSpeed || 1))),
  )
  const bpm = tempo === '' ? suggested : Number(tempo)
  const busy = !!stage
  const take = takes.find((t) => t.id === selected)

  useEffect(() => {
    if (!busy && !backup) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, backup])
  function update(t: Take) {
    setTakes((prev) => [t, ...prev.filter((s) => s.id !== t.id)])
    select(t.id)
  }
  function clearLink() {
    if (parseReviewLink(window.location.hash))
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setLink(undefined)
  }
  useEffect(() => {
    function openUrl() {
      const incoming = parseReviewLink(window.location.hash)
      if (!incoming || busy || backup) return
      void history(incoming)
    }
    openUrl()
    window.addEventListener('hashchange', openUrl)
    return () => window.removeEventListener('hashchange', openUrl)
  }, [busy, backup])
  async function history(incoming?: ReviewLink) {
    const serial = ++requestId.current
    player?.api.pause()
    if (!backup) setError('')
    setShowTakes(true)
    modal.current?.showModal()
    try {
      const r = await fetch('/api/recordings')
      if (!r.ok) throw Error('未能获取录音列表')
      const items: Take[] = await r.json()
      if (requestId.current !== serial || !modal.current?.open) return
      setTakes(items)
      if (incoming) {
        if (!items.some((t) => t.id === incoming.take))
          throw Error('此链接对应的录音不在当前本机录音库中。')
        setLink(incoming)
        select(incoming.take)
        return
      }
      select((id) => (items.some((t) => t.id === id) ? id : (items[0]?.id ?? '')))
    } catch (e) {
      setError(String(e))
    }
  }
  async function convert(t: Take) {
    setStage('转谱中…')
    setError('')
    try {
      const saved = await post('', t.id)
      update(saved)
      setMessage(saved.warning || '已保存 · ' + saved.notes + ' 个音')
    } catch (e) {
      setError('WAV 已保存，可在录音库重试转谱。' + String(e))
    } finally {
      setStage('')
      lock(false)
    }
  }
  async function save(wav: Blob, settings: TakeSettings) {
    lock(true)
    stop.current = null
    setStage('保存中…')
    setError('')
    if (wav.size <= 44) {
      setError('未收到音频，请检查输入后重试。')
      setStage('')
      lock(false)
      return
    }
    try {
      const t = await post(new Blob([JSON.stringify(settings) + '\n', wav]))
      setBackup(undefined)
      update(t)
      await convert(t)
    } catch (e) {
      setStage('')
      setBackup({ wav, settings })
      setError('本地保存失败，请重试或下载 WAV。' + String(e))
    }
  }
  async function start() {
    if (!input || busy || backup) return
    setMessage('')
    setError('')
    setSeconds(0)
    setStage('准备中…')
    lock(true)
    try {
      const settings = takeSettings(bpm, player)
      stop.current = await capture(input, player, settings, setSeconds, (wav) => void save(wav, settings))
      setStage('录音中')
    } catch (e) {
      setError('无法开始录音。' + String(e))
      setStage('')
      lock(false)
    }
  }
  function rescue() {
    if (!backup) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(backup.wav)
    a.download = 'guitar-' + Date.now() + '.wav'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    setBackup(undefined)
    setError('已请求下载 WAV，请检查浏览器下载记录。')
    lock(false)
  }
  return (
    <div className="record-row">
      {stage === '录音中' ? (
        <button className="rec-now" onClick={() => stop.current?.()} aria-label="停止录音并转谱">
          <Stop weight="fill" />
          停止并转谱 · {time(seconds * 1000)}
        </button>
      ) : (
        <button
          className="rec-start"
          onClick={start}
          disabled={!input || busy || !!backup || !Number.isInteger(bpm) || bpm < 30 || bpm > 300}
        >
          <Record weight="fill" />
          {stage || '开始录音'}
        </button>
      )}
      {input && !busy && !backup && (
        <label>
          转谱速度{' '}
          <input
            type="number"
            aria-label="转谱速度"
            min={30}
            max={300}
            value={tempo}
            placeholder={String(suggested)}
            onChange={(e) => setTempo(e.target.value)}
          />{' '}
          BPM
        </label>
      )}
      <span className={error ? 'rec-error' : 'rec-status'}>
        {error ||
          (stage === '录音中'
            ? '仅录所选输入 · 最长 ' +
              Math.floor(Math.min(600, (30 * 1024 * 1024) / (input?.ctx.sampleRate || 48000)) / 60) +
              ' 分钟'
            : stage === '保存中…'
              ? '正在写入本机录音库，请稍候'
              : stage === '转谱中…'
                ? '原始 WAV 已存至本机'
                : message ||
                  (input ? '单音录制 · 停止后自动保存 WAV、音符和 GP 草谱' : '连接输入设备后可录音转谱'))}
      </span>
      {backup && !busy && (
        <>
          <button onClick={() => save(backup.wav, backup.settings)}>重试保存</button>
          <button onClick={rescue}>下载 WAV</button>
        </>
      )}
      <button disabled={busy || !!backup} onClick={() => void history()}>
        <Waveform />
        录音库
      </button>
      <dialog
        ref={modal}
        className="take-modal"
        aria-label="录音库"
        onClose={() => {
          requestId.current++
          setShowTakes(false)
          clearLink()
        }}
        onClick={(e) => {
          if (e.target === modal.current) modal.current.close()
        }}
      >
        <div>
          <h2>
            录音库
            <span className="space" />
            <button aria-label="关闭录音库" onClick={() => modal.current?.close()}>
              <X />
            </button>
          </h2>
          {error && <p className="rec-error">{error}</p>}
          {takes.length ? (
            <>
              <select
                aria-label="选择录音"
                value={selected}
                onChange={(e) => {
                  clearLink()
                  select(e.target.value)
                }}
                disabled={busy}
              >
                {takes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {date(t)} · {t.title} · {time(t.durationMs)}
                  </option>
                ))}
              </select>
              {showTakes && take && (
                <TakeDetail
                  key={link ? [take.id, link.name, link.score, link.ms].join('/') : take.id}
                  link={link}
                  rehearse={(r) => {
                    rehearse(r)
                    modal.current?.close()
                  }}
                  take={take}
                  busy={busy}
                  retry={() => {
                    lock(true)
                    void convert(take)
                  }}
                  open={async (file) => {
                    modal.current?.close()
                    await openScore(file)
                  }}
                />
              )}
            </>
          ) : (
            <p>还没有录音。连接吉他后点「开始录音」，弹完再点「停止并转谱」。</p>
          )}
        </div>
      </dialog>
    </div>
  )
}

function TakeDetail({
  take: t,
  link,
  rehearse,
  busy,
  retry,
  open,
}: {
  take: Take
  link?: ReviewLink
  rehearse: (r: Rehearsal) => void
  busy: boolean
  retry: () => void
  open: (file: File) => Promise<void>
}) {
  const [data, setData] = useState<NoteFile>()
  const [reviewing, setReviewing] = useState(!!link && t.notes !== undefined)
  const [error, setError] = useState('')
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const el = audio.current
    return () => el?.pause()
  }, [])
  useEffect(() => {
    if (t.notes === undefined) return
    const controller = new AbortController()
    fetch(url(t.id, 'notes.json'), { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!Array.isArray(data.notes)) throw Error('音符数据不可用')
        setData(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e))
      })
    return () => controller.abort()
  }, [t.id, t.notes])
  async function importDraft() {
    try {
      const r = await fetch(url(t.id, 'draft.gp'))
      if (!r.ok) throw Error('无法读取草谱')
      await open(new File([await r.blob()], 'Guitar Take.gp'))
    } catch (e) {
      setError(String(e))
    }
  }
  const files = ['guitar.wav']
  if (t.notes !== undefined) files.push('notes.json')
  if (t.tabNotes) files.push('draft.gp')
  return (
    <>
      <div className="take-meta">
        <div className="group">
          <button
            className={!reviewing ? 'chosen' : ''}
            aria-pressed={!reviewing}
            onClick={() => setReviewing(false)}
          >
            音符记录
          </button>
          <button
            className={reviewing ? 'chosen' : ''}
            disabled={!data}
            aria-pressed={reviewing}
            onClick={() => setReviewing(true)}
          >
            演奏复盘
          </button>
        </div>
        <span>{(t.durationMs / 1000).toFixed(1)} 秒</span>
        <span>{t.sampleRate / 1000} kHz</span>
        <span>转谱网格 {t.bpm} BPM · 4/4</span>
        <span>{t.notes ?? '—'} 个音</span>
      </div>
      <audio controls hidden={reviewing} ref={audio} preload="metadata" src={url(t.id, 'guitar.wav')} />
      {reviewing && data ? (
        <ReviewPanel data={data} audio={audio} rehearse={rehearse} link={link} />
      ) : (
        <>
          <div className="take-files">
            {!!t.tabNotes && (
              <button className="primary" onClick={importDraft}>
                <MusicNotesSimple />
                导入并打开草谱
              </button>
            )}
            {t.notes === undefined && (
              <button disabled={busy} onClick={retry}>
                {busy ? '转谱中…' : '重试转谱'}
              </button>
            )}
            {files.map((f) => (
              <a key={f} href={url(t.id, f)} download={t.id.slice(0, 8) + '-' + f}>
                <DownloadSimple />
                {f.split('.')[1].toUpperCase()}
              </a>
            ))}
          </div>
          {(t.warning || error) && <p className="rec-error">{error || t.warning}</p>}
          {data && !!data.notes.length && (
            <NoteTable notes={data.notes} audio={audio} setError={setError} />
          )}
          <code>.library/recordings/{t.id}/</code>
        </>
      )}
    </>
  )
}

const NoteTable = memo(function NoteTable({
  notes,
  audio,
  setError,
}: {
  notes: PlayedNote[]
  audio: React.RefObject<HTMLAudioElement | null>
  setError: (error: string) => void
}) {
  const [page, setPage] = useState(0)
  const size = 100
  const pages = Math.ceil(notes.length / size)
  return (
    <>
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
      <div key={page} className="take-table">
        <table>
          <thead>
            <tr>
              <th>起音 (s)</th>
              <th>音名</th>
              <th>时长 (ms)</th>
              <th>音分</th>
              <th>推测弦品</th>
            </tr>
          </thead>
          <tbody>
            {notes.slice(page * size, (page + 1) * size).map((n) => (
              <tr key={n.startMs}>
                <td>
                  <button
                    onClick={() => {
                      const el = audio.current!
                      el.currentTime = n.startMs / 1000
                      void el.play().catch(() => setError('无法播放录音'))
                    }}
                  >
                    {(n.startMs / 1000).toFixed(3)}
                  </button>
                </td>
                <td>{n.name}</td>
                <td>{n.durationMs}</td>
                <td>
                  {n.cents > 0 ? '+' : ''}
                  {n.cents}
                </td>
                <td>
                  {n.estimatedTab ? n.estimatedTab.string + ' 弦 ' + n.estimatedTab.fret + ' 品' : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        点起音时间回听。弦品为估算，1 弦最细。草谱以首音对齐并量化到 32 分音符，JSON 保留原始检测时间。
      </small>
    </>
  )
})
