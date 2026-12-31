import { useEffect, useRef, useState, type RefObject } from 'react'
import { Repeat, Play, Pause } from '@phosphor-icons/react'

type AudioRef = RefObject<HTMLAudioElement | null>
export type Listen = (startMs: number) => void
export function ReviewTransport({
  peaks,
  duration,
  audio,
  start,
  end,
  range,
  listen,
}: {
  peaks: number[]
  duration: number
  audio: AudioRef
  start: number
  end: number
  range: (a: number, b: number) => void
  listen: Listen
}) {
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [speed, setSpeed] = useState(1)
  const cursor = useRef<HTMLDivElement>(null)
  const output = useRef<HTMLOutputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<number | null>(null)
  useEffect(() => {
    const el = audio.current!
    setPlaying(!el.paused)
    let id = 0
    function update() {
      const ms = el.currentTime * 1000
      if (cursor.current) cursor.current.style.left = (ms / duration) * 100 + '%'
      if (output.current) output.current.value = (ms / 1000).toFixed(2) + ' s'
      if (!el.paused && loop && end > start && (ms >= end || ms < start - 30)) el.currentTime = start / 1000
    }
    function frame() {
      update()
      id = requestAnimationFrame(frame)
    }
    function play() {
      setPlaying(true)
      cancelAnimationFrame(id)
      frame()
    }
    function pause() {
      setPlaying(false)
      cancelAnimationFrame(id)
      update()
    }
    function ended() {
      if (loop && end > start) {
        el.currentTime = start / 1000
        void el.play().catch(() => setLoop(false))
      }
    }
    el.addEventListener('play', play)
    el.addEventListener('pause', pause)
    el.addEventListener('ended', ended)
    el.addEventListener('seeked', update)
    if (el.paused) update()
    else play()
    return () => {
      cancelAnimationFrame(id)
      el.removeEventListener('play', play)
      el.removeEventListener('pause', pause)
      el.removeEventListener('ended', ended)
      el.removeEventListener('seeked', update)
    }
  }, [audio, start, end, loop, duration])
  useEffect(() => {
    const el = audio.current!
    el.playbackRate = speed
    return () => {
      el.playbackRate = 1
    }
  }, [audio, speed])
  useEffect(() => {
    const surface = canvas.current!
    const ctx = surface.getContext('2d')!
    function draw() {
      const w = (surface.width = Math.max(1, Math.round(surface.clientWidth * devicePixelRatio)))
      const h = (surface.height = Math.max(2, Math.round(surface.clientHeight * devicePixelRatio)))
      const max = Math.max(...peaks, 1200)
      const count = Math.min(peaks.length, Math.ceil(surface.clientWidth / 3))
      for (let i = 0; i < count; i++) {
        const peak = Math.max(
          ...peaks.slice(
            Math.floor((i * peaks.length) / count),
            Math.floor(((i + 1) * peaks.length) / count),
          ),
        )
        const amp = Math.max(1, Math.sqrt(peak / max) * h * 0.45)
        ctx.fillStyle = i / count >= start / duration && i / count <= end / duration ? '#77e3c1' : '#59646c'
        ctx.fillRect((i * w) / count, h / 2 - amp, Math.max(1, (w / count) * 0.66), amp * 2)
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(surface)
    draw()
    return () => observer.disconnect()
  }, [peaks, start, end, duration])
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    return Math.round(duration * Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)))
  }
  const view = useRef<HTMLDivElement>(null)
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (drag.current === null || !view.current) return
    const ms = at(e)
    view.current.style.left = (Math.min(ms, drag.current) / duration) * 100 + '%'
    view.current.style.width = (Math.abs(ms - drag.current) / duration) * 100 + '%'
  }
  return (
    <div className="rv-player">
      <button
        className="rv-play"
        aria-label={playing ? '暂停录音' : '播放录音'}
        onClick={() => {
          const el = audio.current!
          if (playing) el.pause()
          else
            listen(
              el.currentTime * 1000 >= end || el.currentTime * 1000 < start ? start : el.currentTime * 1000,
            )
        }}
      >
        {playing ? <Pause weight="fill" /> : <Play weight="fill" />}
      </button>
      <div className="rv-wave">
        <canvas
          ref={canvas}
          aria-label="原始录音波形"
          title="单击定位，拖动选择分析范围"
          onPointerDown={(e) => {
            drag.current = at(e)
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={move}
          onPointerCancel={() => {
            drag.current = null
            if (view.current) view.current.style.width = '0'
          }}
          onPointerUp={(e) => {
            if (drag.current === null) return
            const cur = at(e)
            const a = Math.min(cur, drag.current),
              b = Math.max(cur, drag.current)
            if (b - a > Math.max(80, duration * 0.005)) {
              range(a, b)
              audio.current!.currentTime = a / 1000
            } else audio.current!.currentTime = cur / 1000
            drag.current = null
            if (view.current) view.current.style.width = '0'
          }}
        />
        <div className="rv-drag" ref={view} />
        <div className="rv-cursor" ref={cursor} />
      </div>
      <output ref={output} aria-live="off">
        0.00 s
      </output>
      <button
        className={loop ? 'active' : ''}
        aria-label="循环所选录音"
        title="循环所选录音"
        aria-pressed={loop}
        disabled={end <= start}
        onClick={() => {
          setLoop(!loop)
          if (!loop) listen(start)
        }}
      >
        <Repeat />
      </button>
      <select aria-label="录音回放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
        {[0.5, 0.75, 1, 1.25].map((n) => (
          <option key={n} value={n}>
            {n}×
          </option>
        ))}
      </select>
    </div>
  )
}
