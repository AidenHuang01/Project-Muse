import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { StaveProfile, type model } from '@coderline/alphatab'
import { Parameters, Summary, Changes, Editor, type Diff } from './panels'
import type { Action } from './revision'
import type { Optimization } from './optimizer'
import {
  PencilSimple,
  ArrowsSplit,
  ArrowsLeftRight,
  MagicWand,
  ArrowUUpLeft,
  ArrowUUpRight,
  Waveform,
  FolderOpen,
  Export,
  Plus,
  Keyboard,
  MusicNotesSimple,
  Metronome,
  Repeat,
  SkipBack,
  Play,
  Pause,
  Stop,
  CornersOut,
  SlidersHorizontal,
  Guitar,
  MicrophoneStage,
  Disc,
  PianoKeys,
  Minus,
  ClockCounterClockwise,
  Timer,
  X,
  MusicNote,
  SpeakerHigh,
  CaretDown,
  SidebarSimple,
} from '@phosphor-icons/react'
import { Sheet, type API, type Position, type Selection } from './player'
import { GuitarInput } from './GuitarInput'
import { targetAt } from './guitar'
import type { Song } from './library'
import '@fontsource-variable/geist'
import './style.css'

const fmt = (ms: number) =>
  Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const pitch = (v: number) => 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[v % 12]
async function request(path: string, body?: BodyInit) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'x-muse': '1' }, body } : {})
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}
function Button({
  label,
  active,
  click,
  children,
  disabled = false,
}: {
  label: string
  active?: boolean
  click: () => void
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <button
      title={label}
      aria-label={label}
      className={active ? 'active' : ''}
      disabled={disabled}
      onClick={click}
    >
      {children}
    </button>
  )
}
function Channel({
  a,
  t,
  select,
  active,
}: {
  a: API
  t: model.Track
  select: () => void
  active: boolean
}) {
  const [solo, setSolo] = useState(t.playbackInfo.isSolo),
    [mute, setMute] = useState(t.playbackInfo.isMute),
    [level, setLevel] = useState(100)
  const Icon = t.staves[0].isPercussion
    ? Disc
    : /vocal/i.test(t.name)
      ? MicrophoneStage
      : t.playbackInfo.program < 8
        ? PianoKeys
        : Guitar
  return (
    <section className={active ? 'selected' : ''}>
      <button className="channel" onClick={select}>
        <Icon size={21} />
        <strong>{t.name || '音轨 ' + (t.index + 1)}</strong>
      </button>
      <div className="row">
        <Button
          label={t.name + ' Solo'}
          active={solo}
          click={() => {
            a.changeTrackSolo([t], !solo)
            setSolo(!solo)
          }}
        >
          S
        </Button>
        <Button
          label={t.name + ' Mute'}
          active={mute}
          click={() => {
            a.changeTrackMute([t], !mute)
            setMute(!mute)
          }}
        >
          M
        </Button>
        <input
          aria-label={t.name + ' 音量'}
          type="range"
          min="0"
          max="150"
          value={level}
          style={{ backgroundSize: level / 1.5 + '% 100%' }}
          onChange={(e) => {
            setLevel(+e.target.value)
            a.changeTrackVolume([t], +e.target.value / 100)
          }}
        />
        <small>{level}</small>
      </div>
    </section>
  )
}
const zero = { currentTime: 0, endTime: 0, currentTick: 0, endTick: 0, originalTempo: 0 }
function App() {
  const [songs, setSongs] = useState<Song[]>([]),
    [id, setId] = useState<string>(localStorage.song || ''),
    [version, setVersion] = useState(''),
    [dialog, setDialog] = useState(''),
    [error, setError] = useState(''),
    [drag, setDrag] = useState(false)
  const [showGuitar, setShowGuitar] = useState(false)
  const [recording, setRecording] = useState(false)
  const [practiceReset, setPracticeReset] = useState(0)
  function exitPractice() {
    setPracticeReset((n) => n + 1)
  }
  function stopPlayback() {
    exitPractice()
    api?.stop()
  }
  const [api, setApi] = useState<API>(),
    [ready, setReady] = useState(false),
    [playing, setPlaying] = useState(false),
    [pos, setPos] = useState<Position>(zero),
    [bar, setBar] = useState(1),
    [selection, setSelection] = useState<Selection>()
  const [track, setTrack] = useState(0),
    [chords, setChords] = useState(() => localStorage.chordDiagrams !== 'off'),
    [profile, setProfile] = useState(StaveProfile.ScoreTab),
    [zoom, setZoom] = useState(100),
    [speed, setSpeed] = useState(100),
    [metro, setMetro] = useState(false),
    [count, setCount] = useState(false),
    [volume, setVolume] = useState(90)
  const [loop, setLoop] = useState(false),
    [from, setFrom] = useState(1),
    [to, setTo] = useState(4),
    [side, setSide] = useState(window.innerWidth > 740)
  const [compared, setCompared] = useState('')
  const [preview, setPreview] = useState<{ name: string; diff: Diff } | null>(null)
  const [mode, setMode] = useState('当前'),
    [originalDiff, setOriginalDiff] = useState<Diff>(),
    [report, setReport] = useState<Optimization>(),
    [busy, setBusy] = useState(false)
  const [past, setPast] = useState<string[]>([]),
    [future, setFuture] = useState<string[]>([]),
    [editing, setEditing] = useState(false)
  const seek = useRef(0)
  const pendingOpen = useRef(0)
  const refreshSerial = useRef(0)
  const appliedSerial = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const song = songs.find((s) => s.id === id) ?? songs[0],
    versions = song?.versions ?? [],
    file = versions.find((v) => v.name === version) ?? versions.at(-1)
  const source = (name: string) =>
    '/api/file?id=' +
    song.id +
    '&file=' +
    encodeURIComponent(name) +
    '&v=' +
    versions.find((v) => v.name === name)?.time
  const current = file ? source(file.name) : '',
    original = versions.length ? source(versions[0].name) : ''
  const different = original !== current
  const url = mode === '原谱' ? original : current
  const before = mode === '优化前' && preview !== null
  const readOnly = before || mode === '原谱'
  const playingVersion = before
    ? versions.find((v) => v.name === preview.name)
    : mode === '原谱'
      ? versions[0]
      : file
  const pinned = version && file !== versions.at(-1)
  // Quick comparison repositions notes in the current model, so both sides
  // use its note indices. Only a separately loaded original needs oldNote.
  const quick = preview && (before || mode === '当前')
  const diff = quick ? preview.diff : originalDiff
  const baseline = quick ? '优化前' : '原谱'
  const marks = useMemo(
    () => originalDiff?.changes.filter((x) => x.before).map((x) => ({ ...x, note: x.oldNote })),
    [originalDiff],
  )
  const changed = useMemo(() => diff?.changes.filter((x) => x.after), [diff])
  useEffect(() => {
    let cancelled = false
    setOriginalDiff(undefined)
    setReport(undefined)
    setPreview(null)
    setMode((m) => (m === '优化前' ? '当前' : m))
    if (!different) {
      setMode('当前')
      setCompared('')
      return
    }
    request('diff' + current.slice(current.indexOf('?')))
      .then((data) => {
        if (!cancelled) {
          setOriginalDiff(data.diff)
          setPreview(data.preview)
          setReport(data.report ?? undefined)
          setCompared(current)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e))
          setCompared(current)
        }
      })
    return () => {
      cancelled = true
    }
  }, [current, original])
  const rangeSpec = { track, from, to }
  async function revise(op: Action) {
    if (busy || !file) return
    setBusy(true)
    setError('')
    api?.pause()
    try {
      const visible = before ? source(preview.name) : url
      const path = 'revise' + visible.slice(visible.indexOf('?'))
      if (op.action === 'export') {
        const res = await fetch('/api/' + path, {
          method: 'POST',
          headers: { 'x-muse': '1' },
          body: JSON.stringify(op),
        })
        if (!res.ok) throw Error((await res.json()).error)
        const a = document.createElement('a')
        a.href = URL.createObjectURL(await res.blob())
        a.download = song.title + '-GP7.gp'
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 30000)
        return
      }
      const result = await request(path, JSON.stringify(op))
      setPast([...past, file.name])
      setFuture([])
      seek.current = op.action === 'edit' ? op.edit.bar : op.range.from
      await refresh()
      setVersion('')
      setMode('当前')
      setDialog(result.report ? '优化报告' : '')
      if (result.warnings?.length) setError(result.warnings.join(' / '))
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  function step(back: boolean) {
    const stack = back ? past : future
    if (!file || !stack.length) return
    if (back) {
      setFuture([...future, file.name])
      setPast(past.slice(0, -1))
    } else {
      setPast([...past, file.name])
      setFuture(future.slice(0, -1))
    }
    seek.current = bar
    setMode('当前')
    setVersion(stack.at(-1)!)
  }
  function toggle(m: string) {
    if ((m === '原谱') !== (mode === '原谱')) seek.current = bar
    setMode(m)
    setEditing(false)
    setSelection(undefined)
  }
  function quickCompare() {
    if (!different || !ready || !diff) return
    toggle(readOnly ? '当前' : preview ? '优化前' : '原谱')
  }
  function go(n: number, t = track) {
    setDialog('')
    if (!score?.tracks[t]) return
    setTrack(t)
    jump(n)
  }
  const pair = mode === '并排' && different
  const controls = (
    <div className="row">
      第
      <input
        aria-label="起始小节"
        type="number"
        value={from}
        onChange={(e) => {
          range(false)
          setFrom(+e.target.value)
        }}
      />
      至
      <input
        aria-label="结束小节"
        type="number"
        value={to}
        onChange={(e) => {
          range(false)
          setTo(+e.target.value)
        }}
      />
      小节{' '}
      <button
        onClick={() => {
          range(false)
          setFrom(1)
          setTo(total)
        }}
      >
        全曲
      </button>
    </div>
  )
  const score = api?.score,
    staff = score?.tracks[track]?.staves[0],
    total = score?.masterBars.length ?? 1,
    mb = score?.masterBars[bar - 1]
  function open(key: string, name = '') {
    pendingOpen.current++
    seek.current = 0
    setPast([])
    setFuture([])
    setMode('当前')
    setEditing(false)
    localStorage.song = key
    setId(key)
    setVersion(name)
    setDialog('')
    setError('')
    if (song?.id !== key) {
      setTrack(0)
      setBar(1)
      setFrom(1)
      setTo(4)
    }
  }
  async function refresh() {
    const serial = ++refreshSerial.current
    const s: Song[] = await request('songs')
    // A slower poll may still have the library from before the last import.
    if (serial < appliedSerial.current) return
    appliedSerial.current = serial
    setSongs((prev) => (JSON.stringify(prev) === JSON.stringify(s) ? prev : s))
    setId((prev) => (s.some((entry) => entry.id === prev) ? prev : (s[0]?.id ?? '')))
  }
  useEffect(() => {
    const run = () => refresh().catch((e) => setError(String(e)))
    run()
    const timer = setInterval(run, 2500)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    setReady(false)
    setPlaying(false)
    setApi(undefined)
    setPos(zero)
    setLoop(false)
    setSelection(undefined)
  }, [url])
  async function upload(f?: File) {
    if (!f) return
    const selection = ++pendingOpen.current
    try {
      const r = await request('import?name=' + encodeURIComponent(f.name), f)
      await refresh()
      // Always keep both files, but respect the user's last selection.
      if (selection === pendingOpen.current) open(r.id)
    } catch (e) {
      if (selection === pendingOpen.current) setError(String(e))
    }
  }
  useEffect(() => {
    if (api && ready) {
      api.playbackSpeed = speed / 100
      api.metronomeVolume = metro ? 0.7 : 0
      api.countInVolume = count ? 0.8 : 0
      api.masterVolume = volume / 100
    }
  }, [api, ready, speed, metro, count, volume])
  function range(on: boolean, start = from, end = to) {
    if (!api?.tickCache || !score) return
    if (
      on &&
      (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end > total || start > end)
    ) {
      setError('请检查小节范围')
      return
    }
    const lookup = api.tickCache
    const first = lookup.getMasterBarStart(score.masterBars[on ? start - 1 : 0])
    const last = on
      ? lookup.masterBars.find((m) => m.start >= first && m.masterBar.index === end - 1)
      : null
    if (on && !last) {
      setError('找不到可播放的小节')
      return
    }
    exitPractice()
    api.playbackRange = last ? { startTick: first, endTick: last.end - 1 } : null
    api.isLooping = on
    setLoop(on)
    if (on) {
      api.tickPosition = first
      reveal(api, start)
    }
  }
  function reveal(a: API, i: number) {
    const top = a.boundsLookup?.findMasterBarByIndex(i - 1)?.realBounds.y
    const el = a.settings.player.scrollElement
    if (top !== undefined && el instanceof HTMLElement) el.scrollTop = Math.max(0, top - 30)
    else a.scrollToCursor()
  }
  function jump(i: number) {
    if (api?.tickCache && score?.masterBars[i - 1]) {
      exitPractice()
      if (loop && (i < from || i > to)) range(false)
      api.tickPosition = api.tickCache.getMasterBarStart(score.masterBars[i - 1])
      setBar(i)
      reveal(api, i)
    }
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (busy || document.querySelector('.take-modal[open]')) return
      if (e.key === 'Escape') setDialog('')
      if (!dialog && e.ctrlKey && e.key === 'z') {
        e.preventDefault()
        step(!e.shiftKey)
        return
      }
      if (
        dialog ||
        /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) ||
        e.ctrlKey ||
        e.metaKey
      )
        return
      const actions: Record<string, () => void> = {
        ' ': () => api?.playPause(),
        ArrowLeft: () => jump(bar - 1),
        ArrowRight: () => jump(bar + 1),
        l: () => range(!loop),
        q: () => {
          if (!e.repeat) quickCompare()
        },
        m: () => setMetro(!metro),
        f: fullscreen,
        '[': () => setSpeed(Math.max(speed - 5, 25)),
        ']': () => setSpeed(Math.min(speed + 5, 200)),
        Home: stopPlayback,
      }
      if (actions[e.key]) {
        e.preventDefault()
        actions[e.key]()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const importButton = (
    <button className="primary" onClick={() => input.current?.click()}>
      <Plus weight="bold" />
      导入乐谱
    </button>
  )
  const props = {
    track,
    chords,
    scale: zoom / 100,
    profile: staff?.isPercussion ? StaveProfile.Score : profile,
    onError: setError,
  }
  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        upload(e.dataTransfer.files[0])
      }}
    >
      <input
        hidden
        ref={input}
        type="file"
        accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.gp8"
        onChange={(e) => {
          upload(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <header>
        <b className="brand">
          <Waveform weight="bold" size={30} />
          Muse
        </b>
        <i />
        <button onClick={() => setDialog('乐谱库')}>
          <FolderOpen />
          乐谱库
          <CaretDown size={13} />
        </button>
        <span className="space" />
        <button
          aria-pressed={showGuitar}
          disabled={recording}
          className={showGuitar ? 'active' : ''}
          onClick={() => setShowGuitar(!showGuitar)}
        >
          <Guitar /> 吉他输入
        </button>
        <Button label="快捷键" click={() => setDialog('快捷键')}>
          <Keyboard />
        </Button>
        <Button label="版本历史" disabled={!song} click={() => setDialog('版本历史')}>
          <ClockCounterClockwise />
        </Button>
        {pinned && (
          <button className="active" onClick={() => open(song.id)}>
            返回最新版本
          </button>
        )}
        <i />
        {file && (
          <button onClick={() => revise({ action: 'export' })}>
            <Export />
            导出 GP7
          </button>
        )}
        {importButton}
      </header>
      {showGuitar && (
        <GuitarInput
          recording={recording}
          lock={setRecording}
          openScore={upload}
          target={ready ? targetAt(api, track, pos.currentTick) : null}
          playerReady={ready}
          player={
            api && !staff?.isPercussion
              ? {
                  api,
                  track,
                  tick: pos.currentTick,
                  source: playingVersion && {
                    songId: song.id,
                    version: playingVersion.name,
                    modified: playingVersion.time,
                    range: loop ? { from, to } : undefined,
                  },
                  onBar: setBar,
                  reset: practiceReset,
                  canWait: !editing && !dialog,
                }
              : undefined
          }
          close={() => setShowGuitar(false)}
        />
      )}
      {!song ? (
        <article>
          <Guitar size={54} />
          <h1>打开 Guitar Pro 乐谱</h1>
          <p>拖入 GP3、GP4、GP5、GPX 或 GP 文件</p>
          {importButton}
        </article>
      ) : (
        <>
          <div className="work">
            {side && (
              <aside>
                <h3>
                  <SlidersHorizontal />
                  音轨 <small>{score?.tracks.length}</small>
                  <span className="space" />
                  <Button label="收起" click={() => setSide(false)}>
                    <SidebarSimple />
                  </Button>
                </h3>
                {api &&
                  score?.tracks.map((t) => (
                    <Channel
                      key={url + t.index}
                      a={api}
                      t={t}
                      select={() => {
                        setTrack(t.index)
                        setSelection(undefined)
                      }}
                      active={t.index === track}
                    />
                  ))}
              </aside>
            )}
            <main>
              <div className="title">
                {!side && (
                  <Button label="展开音轨" click={() => setSide(true)}>
                    <SidebarSimple />
                  </Button>
                )}
                <div>
                  <h1>{score?.title || song.title}</h1>
                  <span>
                    {score?.artist || score?.music || '未知作者'}
                    {score?.music && score.music !== score.artist && score.artist
                      ? ' · 作曲 ' + score.music
                      : ''}
                  </span>
                </div>
                <span className="space" />
                <div className="meta">
                  <MusicNote weight="fill" />
                  {Math.round(pos.originalTempo || score?.tempo || 0)} BPM <i />
                  {mb?.timeSignatureNumerator}/{mb?.timeSignatureDenominator}
                  <i />
                  {staff?.isPercussion ? '打击乐' : staff?.tuning.slice().reverse().map(pitch).join(' ')}
                  {staff?.capo ? ' · Capo ' + staff.capo : ''}
                </div>
              </div>
              <nav>
                <div className="group">
                  {[
                    [StaveProfile.ScoreTab, '双谱'],
                    [StaveProfile.Tab, '六线谱'],
                    [StaveProfile.Score, '五线谱'],
                  ].map(([k, v]) => (
                    <button
                      key={k}
                      className={profile === k ? 'chosen' : ''}
                      onClick={() => setProfile(+k)}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                <button
                  aria-pressed={chords}
                  className={chords ? 'active' : ''}
                  disabled={staff?.isPercussion || !staff?.tuning.length}
                  title="扫弦换和弦或换指型时，在谱上显示和弦名称和实际按法"
                  onClick={() => {
                    localStorage.chordDiagrams = chords ? 'off' : 'on'
                    setChords(!chords)
                  }}
                >
                  <Guitar />
                  和弦图
                </button>
                <i />
                <Button label="缩小" click={() => setZoom(Math.max(50, zoom - 10))}>
                  <Minus />
                </Button>
                {zoom}%
                <Button label="放大" click={() => setZoom(Math.min(200, zoom + 10))}>
                  <Plus />
                </Button>
                <span className="space" />
                <Button label="撤销" disabled={!past.length} click={() => step(true)}>
                  <ArrowUUpLeft />
                </Button>
                <Button label="重做" disabled={!future.length} click={() => step(false)}>
                  <ArrowUUpRight />
                </Button>
                <Button
                  label="编辑"
                  active={editing}
                  disabled={!ready || readOnly || staff?.isPercussion}
                  click={() => setEditing(!editing)}
                >
                  <PencilSimple />
                </Button>
                <button disabled={!ready} onClick={() => setDialog('练习范围')}>
                  <Repeat />
                  小节 {from}–{to}
                  <CaretDown size={12} />
                </button>
                <button
                  className="active"
                  disabled={!ready || readOnly || staff?.isPercussion}
                  onClick={() => setDialog('指法优化')}
                >
                  <MagicWand />
                  指法优化
                </button>
                <Button label="全屏" click={fullscreen}>
                  <CornersOut />
                </Button>
              </nav>
              {editing && (
                <div className="compare">
                  点击音符或休止符进行编辑 <button onClick={() => setEditing(false)}>完成</button>
                </div>
              )}
              {different && (
                <div className="compare">
                  <button
                    className={readOnly ? 'quick active' : 'quick'}
                    aria-label="一键对比"
                    aria-pressed={readOnly}
                    title={readOnly ? '返回当前版本 (Q)' : '查看 ' + (preview?.name ?? '原谱') + ' (Q)'}
                    disabled={!ready || !diff}
                    onClick={quickCompare}
                  >
                    <ArrowsLeftRight />
                    一键对比 <kbd>Q</kbd>
                  </button>
                  <span aria-live="polite" className="compare-state">
                    {before ? '优化前' : mode === '原谱' ? '原谱' : preview ? '优化后' : '当前版本'}
                  </span>
                  <i />
                  <ArrowsSplit />
                  {['原谱', '当前', '并排'].map((m) => (
                    <button key={m} className={mode === m ? 'chosen' : ''} onClick={() => toggle(m)}>
                      {m}
                    </button>
                  ))}
                  <span>{pair ? '左侧原谱 · 右侧当前版本播放' : ''}</span>
                  <span className="space" />
                  {report && <button onClick={() => setDialog('优化报告')}>优化报告</button>}
                  <button disabled={!ready || !diff} onClick={() => setDialog('改动明细')}>
                    <span className="change-key">{quick ? '本次优化' : '相对原谱'}</span>
                    改动 {diff ? diff.changes.length + diff.rhythmChanges.length : ''}
                  </button>
                  <button disabled={!ready || !diff || !score} onClick={() => setDialog('恢复小节')}>
                    恢复小节
                  </button>
                </div>
              )}
              <div className="scores">
                {pair && (
                  <div className="scroll" key="original">
                    <Sheet {...props} silent url={original} marks={marks} />
                  </div>
                )}
                <div
                  className="scroll"
                  key={url}
                  onScroll={(e) => {
                    if (pair) {
                      const el = e.currentTarget,
                        left = el.previousElementSibling
                      if (left)
                        left.scrollTop =
                          (el.scrollTop * (left.scrollHeight - left.clientHeight)) /
                          Math.max(1, el.scrollHeight - el.clientHeight)
                    }
                  }}
                >
                  {!different || compared === current ? (
                    <Sheet
                      {...props}
                      url={url}
                      marks={mode === '原谱' ? marks : changed}
                      before={before ? preview.diff.changes : undefined}
                      onLoad={(a) => {
                        setApi(a)
                        if (!a.score?.tracks[track]) setTrack(0)
                        setTo((h) => Math.min(h, a.score!.masterBars.length))
                      }}
                      onReady={(a) => {
                        setReady(true)
                        if (seek.current && a.tickCache && a.score) {
                          const n = Math.min(seek.current, a.score.masterBars.length)
                          a.tickPosition = a.tickCache.getMasterBarStart(a.score.masterBars[n - 1])
                          setBar(n)
                          reveal(a, n)
                          seek.current = 0
                        }
                      }}
                      onPlaying={(active) => {
                        if (active) exitPractice()
                        setPlaying(active)
                      }}
                      onBar={setBar}
                      onPosition={setPos}
                      onSelect={(s) => {
                        exitPractice()
                        if (loop && (s.bar < from || s.bar > to)) range(false)
                        setSelection(s)
                        setBar(s.bar)
                        if (editing) setDialog('编辑音符')
                      }}
                    />
                  ) : (
                    <p className="loading">正在比对原谱…</p>
                  )}
                </div>
              </div>
            </main>
          </div>
          <footer>
            <div className="timeline">
              {fmt(pos.currentTime)}
              <input
                aria-label="进度"
                type="range"
                max={pos.endTick || 1}
                value={pos.currentTick}
                style={{ backgroundSize: (100 * pos.currentTick) / (pos.endTick || 1) + '% 100%' }}
                onChange={(e) => {
                  if (api) {
                    exitPractice()
                    if (loop) range(false)
                    api.tickPosition = +e.target.value
                    api.scrollToCursor()
                  }
                }}
              />
              {fmt(pos.endTime)}
            </div>
            <div className="transport">
              <div className="row">
                <Button label="回到开头" click={() => jump(1)}>
                  <SkipBack weight="fill" />
                </Button>
                <button
                  className="play"
                  aria-label={playing ? '暂停' : '播放'}
                  disabled={!ready}
                  onClick={() => api?.playPause()}
                >
                  {playing ? <Pause weight="fill" /> : <Play weight="fill" />}
                </button>
                <Button label="停止" click={stopPlayback}>
                  <Stop weight="fill" />
                </Button>
                <i />
                <span>
                  {bar} / {total} 小节
                </span>
              </div>
              <div className="row">
                <Button label="循环" active={loop} click={() => range(!loop)}>
                  <Repeat />
                </Button>
                <Button label="节拍器" active={metro} click={() => setMetro(!metro)}>
                  <Metronome />
                </Button>
                <Button label="预备拍" active={count} click={() => setCount(!count)}>
                  <Timer />
                </Button>
                <i />
                <button onClick={() => setDialog('播放速度')}>
                  {speed}% <CaretDown size={13} />
                </button>
              </div>
              <div className="row volume">
                <SpeakerHigh />
                <input
                  type="range"
                  aria-label="总音量"
                  value={volume}
                  style={{ backgroundSize: volume + '% 100%' }}
                  onChange={(e) => setVolume(+e.target.value)}
                />
              </div>
            </div>
          </footer>
        </>
      )}
      {dialog && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDialog('')
          }}
        >
          <div role="dialog">
            <h2>
              {dialog}
              <span className="space" />
              <Button label="关闭" click={() => setDialog('')}>
                <X />
              </Button>
            </h2>
            {dialog === '指法优化' && (
              <>
                {controls}
                <Parameters
                  submit={(options, all) => revise({ action: 'optimize', options, all, range: rangeSpec })}
                />
              </>
            )}
            {dialog === '恢复小节' && (
              <>
                {controls}
                <p>将当前音轨的指定范围还原至导入时的版本。</p>
                <button className="primary" onClick={() => revise({ action: 'restore', range: rangeSpec })}>
                  恢复并保存
                </button>
              </>
            )}
            {dialog === '优化报告' &&
              (report ? (
                ('tracks' in report ? report.tracks : [report]).map((r) => (
                  <Summary key={r.range.track} report={r} jump={(n) => go(n, r.range.track)} />
                ))
              ) : (
                <p>读取报告中…</p>
              ))}
            {dialog === '改动明细' && diff && (
              <Changes diff={diff} baseline={baseline} jump={(t, n) => go(n, t)} />
            )}
            {dialog === '编辑音符' && selection && score && (
              <Editor
                selection={selection}
                b={
                  score.tracks[selection.track].staves[selection.staff].bars[selection.bar - 1].voices[
                    selection.voice
                  ].beats[selection.beat]
                }
                save={(edit) => revise({ action: 'edit', edit })}
              />
            )}
            {dialog === '快捷键' && (
              <p>
                空格　播放 / 暂停　　Home　停止
                <br />← →　前后小节　　　[ ]　调整速度
                <br />
                L　循环　　M　节拍器　　F　全屏
                <br />
                Q　一键对比，切换优化前后
              </p>
            )}
            {dialog === '乐谱库' && (
              <>
                {songs.map((s) => (
                  <button className="item" key={s.id} onClick={() => open(s.id)}>
                    <MusicNotesSimple />
                    {s.title}
                    <span className="space" />
                    {s.versions.length} 个版本
                  </button>
                ))}
                {importButton}
              </>
            )}
            {dialog === '版本历史' &&
              versions.map((v, i) => (
                <button
                  key={v.name}
                  className={'item ' + (file === v ? 'active' : '')}
                  onClick={() => open(song.id, v.name)}
                >
                  {i ? v.name : '原始文件'} <small>{new Date(v.time).toLocaleString()}</small>
                </button>
              ))}
            {dialog === '播放速度' && (
              <>
                <h1>{speed}%</h1>
                <input
                  aria-label="变速"
                  type="range"
                  min="25"
                  max="200"
                  value={speed}
                  onChange={(e) => setSpeed(+e.target.value)}
                />
                <p />
                <div className="row">
                  {[25, 50, 75, 100, 150, 200].map((n) => (
                    <button key={n} onClick={() => setSpeed(n)}>
                      {n}%
                    </button>
                  ))}
                </div>
              </>
            )}
            {dialog === '练习范围' && (
              <>
                {controls}
                <p />
                <div className="row">
                  <button
                    onClick={() => {
                      range(false)
                      setFrom(bar)
                      setTo(Math.min(total, bar + 3))
                    }}
                  >
                    从当前小节开始
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      range(true)
                      setDialog('')
                    }}
                  >
                    循环练习
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {busy && <div className="overlay">正在导出并验证乐谱…</div>}
      {drag && <div className="overlay drop">松开以导入乐谱</div>}
      {error && (
        <button className="error" onClick={() => setError('')}>
          {error}
          <X />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
