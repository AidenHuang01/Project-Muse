import { useEffect, useRef, useState } from 'react'
import { Guitar, PlugsConnected, X } from '@phosphor-icons/react'
import { WaitPractice, type PracticePlayer } from './WaitPractice'
import { FollowPractice } from './FollowPractice'
import { Recorder } from './Recorder'
import type { Rehearsal } from './review/api'
import type { InputSource } from './capture'
import {
  feedback,
  monitor,
  noteLabel,
  quiet,
  rawAudio,
  stopStream,
  thrInput,
  type targetAt,
} from './guitar'

async function inputs() {
  const list = await navigator.mediaDevices.enumerateDevices()
  return list.filter((d) => d.kind === 'audioinput' && d.deviceId && d.label)
}

function message(e: unknown) {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError') return '请在浏览器的站点设置中允许麦克风访问，再重新连接。'
    if (e.name === 'NotReadableError')
      return '无法打开设备，请检查 Windows 输入权限和其他音频软件的独占设置。'
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
      return '未找到输入，请检查 USB 连接后重试。'
  }
  return '连接失败，请检查音频设备。'
}

export function GuitarInput({
  target,
  close,
  player,
  playerReady,
  recording,
  lock,
  openScore,
  rehearse,
}: {
  rehearse: (r: Rehearsal) => void
  recording: boolean
  lock: (busy: boolean) => void
  openScore: (file: File) => Promise<void>
  target: ReturnType<typeof targetAt>
  close: () => void
  player?: PracticePlayer
  playerReady: boolean
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState('')
  const [source, setSource] = useState<InputSource>()
  const [error, setError] = useState('')
  const [reading, setReading] = useState(quiet)
  const session = useRef<AbortController | null>(null)

  function stop(issue = '') {
    session.current?.abort()
    session.current = null
    setBusy(false)
    setLive('')
    setSource(undefined)
    setReading(quiet)
    setError(issue)
  }

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('请使用本机 localhost 或 127.0.0.1 地址，在 Chrome 或 Edge 中打开。')
      return
    }
    let alive = true
    async function refresh() {
      try {
        const available = await inputs()
        if (!alive || session.current) return
        setDevices(available)
        setId((prev) =>
          available.some((d) => d.deviceId === prev) ? prev : (thrInput(available)?.deviceId ?? ''),
        )
      } catch (e) {
        if (alive) setError(message(e))
      }
    }
    function leave() {
      stop()
    }
    void refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    window.addEventListener('pagehide', leave)
    return () => {
      alive = false
      session.current?.abort()
      navigator.mediaDevices.removeEventListener('devicechange', refresh)
      window.removeEventListener('pagehide', leave)
    }
  }, [])

  async function connect() {
    stop()
    const controller = new AbortController()
    session.current = controller
    const { signal } = controller
    setBusy(true)
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' })
      signal.addEventListener('abort', () => void ctx.close())
      await ctx.resume()
      if (signal.aborted) return
      let selected = id
      if (!selected) {
        // Before permission, browsers redact device IDs and labels. Never
        // connect the temporary authorization stream to the analyser.
        let available = await inputs()
        if (signal.aborted) return
        if (!available.length) {
          const access = await navigator.mediaDevices.getUserMedia({ audio: rawAudio })
          const release = () => stopStream(access)
          signal.addEventListener('abort', release)
          try {
            if (!signal.aborted) available = await inputs()
          } finally {
            signal.removeEventListener('abort', release)
            release()
          }
        }
        if (signal.aborted) return
        setDevices(available)
        selected = thrInput(available)?.deviceId ?? ''
        if (!selected) {
          stop('没有识别到 THR，请检查 USB 或手动选择输入。')
          return
        }
        setId(selected)
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...rawAudio, deviceId: { exact: selected } },
      })
      if (signal.aborted) {
        stopStream(stream)
        return
      }
      signal.addEventListener('abort', () => stopStream(stream))
      const track = stream.getAudioTracks()[0]
      if (!track || track.readyState === 'ended') {
        stop('输入已断开，请重新连接。')
        return
      }
      track.addEventListener(
        'ended',
        () => {
          stop('设备已断开，请重新选择输入。')
          setId('')
          setDevices([])
        },
        { signal },
      )
      const detach = monitor(stream, ctx, setReading)
      signal.addEventListener('abort', detach)
      setLive(track.label || '音频输入')
      setSource({ ctx, stream })
      setBusy(false)
    } catch (e) {
      if (!signal.aborted) stop(message(e))
    }
  }

  const { pitch, db } = reading
  const status = feedback(target, pitch)
  const level = db <= -90 ? '−∞' : db.toFixed(1)
  const cents = pitch ? (pitch.cents > 0 ? '+' : '') + pitch.cents + ' 音分' : ''
  return (
    <div className="guitar-input" role="region" aria-label="吉他输入面板">
      <div className="input-source">
        <Guitar weight="duotone" />
        <select
          aria-label="吉他输入设备"
          disabled={busy || recording || !devices.length}
          value={id}
          title={live || '选择音频接口'}
          onChange={(e) => {
            stop()
            setId(e.target.value)
          }}
        >
          <option value="">{devices.length ? '请选择音频输入' : '授权后自动查找 THR'}</option>
          {devices.map((d) => (
            <option value={d.deviceId} key={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
        {busy || live ? (
          <button className="input-stop" disabled={recording} onClick={() => stop()}>
            {busy ? '取消连接' : '断开'}
          </button>
        ) : (
          <button className="primary" disabled={!navigator.mediaDevices?.getUserMedia} onClick={connect}>
            <PlugsConnected />
            {id ? '连接' : '授权并连接'}
          </button>
        )}
      </div>
      {live ? (
        <div className="input-monitor">
          <div
            className="input-meter"
            role="meter"
            aria-label="输入峰值"
            aria-valuenow={Math.min(0, Math.round(db))}
            aria-valuemin={-90}
            aria-valuemax={0}
          >
            <div>
              <span style={{ width: Math.max(0, Math.min(100, ((db + 72) / 72) * 100)) + '%' }} />
            </div>
            <small className={db >= -1 ? 'hot' : ''}>
              {db >= -1 ? '接近削波 · ' : ''}
              {level} dBFS
            </small>
          </div>
          <div className="live-pitch">
            <strong>{pitch ? noteLabel(pitch.midi) : '—'}</strong>
            <small>
              {pitch ? pitch.hz.toFixed(1) + ' Hz · ' + cents : db < -60 ? '请拨弦' : '请弹单音'}
            </small>
          </div>
          <div className="input-match">
            <small>{typeof target === 'number' ? '谱面 ' + noteLabel(target) : '实时输入'}</small>
            <b className={status === '音准吻合' ? 'matched' : ''}>{status}</b>
          </div>
        </div>
      ) : (
        <span className="input-hint" role="status">
          {error ||
            (busy
              ? '正在连接，请允许浏览器访问麦克风…'
              : devices.length
                ? '用音箱直接监听。拨单音测音高，跟谱时对照当前音符。'
                : '首次授权可能短暂打开默认输入以读取设备名。只有点「开始录音」才会保存音频。')}
        </span>
      )}
      {live && playerReady && player?.canWait && (
        <WaitPractice key={player.track + '-' + player.reset} player={player} reading={reading} />
      )}
      {live && playerReady && player && (
        <FollowPractice key={player.track} api={player.api} track={player.track} reading={reading} />
      )}
      <Recorder input={source} player={player} lock={lock} openScore={openScore} rehearse={rehearse} />
      <button className="close-input" disabled={recording} aria-label="关闭吉他输入" onClick={close}>
        <X />
      </button>
    </div>
  )
}
