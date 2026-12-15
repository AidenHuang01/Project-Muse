import { check, scope, where, protectedReason, type Range, type Score, type Beat, type Note } from './score'
import { settings, phrasing, type Options, type Phrase } from './config'
import { gripKey, pattern, riffBlocks, strums, type Pattern } from './patterns'
import { assign, grip, type Fingering } from './hand'
export { settings, defaults, type Options } from './config'
type Shape = {
  key: string
  notes: Fingering[]
  low: number
  high: number
  span: number
  local: number
  fingers: number
  groups: number[][]
  barre: number
}
type Frame = {
  continueGrip?: boolean
  pattern?: string
  sharedPosition?: number
  beat: Beat
  old: Shape
  choices: Shape[]
  inside: boolean
  reason: string
  options: Options
  phrase?: Phrase
  bpm: number
  interval: number
}
const sum = (x: number[]) => x.reduce((a, b) => a + b, 0)
const mean = (x: number[]) => sum(x) / Math.max(x.length, 1)
function shape(notes: Fingering[], orig: Note[], o: Options): Shape {
  const frets = notes.map((n) => n.fret).filter((f) => f > 0)
  const low = frets.length ? Math.min(...frets) : 0
  const high = frets.length ? Math.max(...frets) : 0
  const span = high - low
  const { groups, barre } = grip(notes)
  const fingers = groups.length
  const gaps =
    Math.max(...notes.map((n) => n.string)) - Math.min(...notes.map((n) => n.string)) + 1 - notes.length
  const rhythm = o.role === 'rhythm'
  let local =
    o.stretch * (span ** 2 + 0.45 * barre + Math.max(0, fingers - 2) * 0.5) +
    Math.max(0, span - o.span) * 20 +
    Math.max(0, fingers - 4) * 40
  local += (Math.max(0, gaps) * (rhythm ? 1.1 : 0.25) * o.skip) / 5
  for (const [i, n] of notes.entries()) {
    const delta = Math.abs(n.string - orig[i].string)
    const tone = delta + (!n.fret !== !orig[i].fret ? 1.5 : 0)
    local += o.change * (o.keep ? 1.0 : 0.1) * delta + o.timbre * tone * (o.style === 'j-pop' ? 1.5 : 1)
    local += n.fret
      ? Math.abs(n.fret - o.target) * 0.35 + (o.avoidHigh ? Math.max(0, n.fret - 12) * 1.4 : 0)
      : o.openWeight * (o.open ? -2 : rhythm ? 0.9 : 0.45)
  }
  return { key: gripKey(notes), notes, low, high, span, local, fingers, groups, barre }
}
function alternatives(n: Note, o: Options) {
  const st = n.beat.voice.bar.staff
  return st.tuning
    .map((pitch, i) => ({
      string: st.tuning.length - i,
      fret: n.realValue + st.transpositionPitch - st.capo - pitch,
    }))
    .filter((p) => Number.isInteger(p.fret) && p.fret >= o.min && p.fret <= o.max)
}
function build(b: Beat, inside: boolean, lock: string, o: Options, bpm: number, phrase?: Phrase): Frame {
  const meta = { beat: b, inside, options: o, phrase, bpm, interval: quarter }
  const old = shape(
    b.notes.map(({ string, fret }) => ({ string, fret })),
    b.notes,
    o,
  )
  const fixed = (reason: string) => ({ ...meta, old, choices: [old], reason })
  if (new Set(b.notes.map((n) => n.realValue)).size !== b.notes.length) return fixed('同音重叠，保留弦别')
  if (phrase?.lock) return fixed('乐句保护 · ' + phrase.label)
  if (!inside || lock) return fixed(lock)
  const candidates = b.notes.map((n) => alternatives(n, o))
  // Preserve the signed string gap of octave pairs, including intervening muted strings.
  const octave = b.notes.map((n, i) =>
    b.notes
      .slice(0, i)
      .map((m, j) => (Math.abs(m.realValue - n.realValue) === 12 ? j : -1))
      .filter((j) => j >= 0),
  )
  const choices: Shape[] = [],
    used = new Set<number>(),
    path: Fingering[] = []
  let steps = 0
  function walk(i: number, min: number, max: number) {
    if (++steps > 12000) return
    if (i === candidates.length) {
      const p = shape(path.slice(), b.notes, o)
      if (p.fingers <= 4) choices.push(p)
      return
    }
    for (const p of candidates[i]) {
      if (used.has(p.string)) continue
      if (octave[i].some((j) => p.string - path[j].string !== b.notes[i].string - b.notes[j].string))
        continue
      const lo = p.fret ? Math.min(min, p.fret) : min,
        hi = Math.max(max, p.fret)
      if (hi - lo > o.span) continue
      path.push(p)
      used.add(p.string)
      walk(i + 1, lo, hi)
      used.delete(p.string)
      path.pop()
    }
  }
  walk(0, Infinity, 0)
  if (steps > 12000) return fixed('组合过多')
  if (!choices.length) return fixed('品位、跨度或手指约束无解')
  choices.sort((a, b) => a.local - b.local)
  const best = choices.slice(0, 48)
  const unchanged = choices.find((c) =>
    c.notes.every((p, i) => p.string === b.notes[i].string && p.fret === b.notes[i].fret),
  )
  if (unchanged && !best.includes(unchanged)) best.push(unchanged)
  return { ...meta, old, choices: best, reason: '' }
}
// Keep a rolling hand position across bar lines. An open string occupies time but
// neither stretches the left hand to fret zero nor erases its previous position.
const windowSize = 8
const quarter = 960 // alphaTab playback ticks
type Step = {
  p: Shape
  cost: number
  prev?: Step
  span: number
  shift: number
  cross: number
  speed: number
  skippedStrings: number
  positionMin: number
  positionMax: number
}
function breakBefore(frames: Frame[], i: number) {
  if (!i) return true
  const prev = frames[i - 1].beat
  return (
    frames[i].beat.absolutePlaybackStart - prev.absolutePlaybackStart - prev.playbackDuration >= quarter
  )
}
function contextLength(frames: Frame[], i: number) {
  if (breakBefore(frames, i)) return -1
  const now = frames[i].beat.absolutePlaybackStart
  let start = i
  while (start > 0 && i - start < windowSize - 1) {
    const previous = frames[start - 1].beat
    if (
      breakBefore(frames, start) ||
      previous.playbackDuration >= 2 * quarter ||
      now - previous.absolutePlaybackStart >= 4 * quarter
    )
      break
    start--
  }
  return i - start
}
function extend(prev: Step | undefined, p: Shape, count: number, frame: Frame): Step {
  const o = frame.options
  let low = p.low || Infinity,
    high = p.high
  let node = prev
  for (let i = 0; node && i < count; i++, node = node.prev) {
    if (!node.p.low) continue
    low = Math.min(low, node.p.low)
    high = Math.max(high, node.p.high)
  }
  const span = high ? high - low : 0
  // A hand covering frets 9..12 can play 10,12,9,12 without shifting.
  // Intersect feasible index-finger positions, moving only when they no longer overlap.
  const min = p.low ? Math.min(p.low, Math.max(1, p.high - o.span)) : 1
  const max = p.low || Infinity
  const hand = count < 0 ? undefined : prev
  const prevMin = hand?.positionMin ?? 1,
    prevMax = hand?.positionMax ?? Infinity
  const shift = Math.max(0, min - prevMax, prevMin - max)
  const positionMin = Math.min(max, Math.max(min, prevMin))
  const positionMax = Math.min(max, Math.max(min, prevMax))
  let cross = 0,
    skippedStrings = 0
  if (hand) {
    for (const n of p.notes) {
      let distance = Infinity
      for (const m of hand.p.notes) distance = Math.min(distance, Math.abs(n.string - m.string))
      cross += distance / p.notes.length
      skippedStrings += Math.max(0, distance - 1) ** 2 / p.notes.length
    }
  }
  // Rate relative to eighth notes at 120 BPM. A pause makes repositioning easier.
  const speed = count > 0 ? Math.min(4, Math.max(0, (frame.bpm * quarter) / (240 * frame.interval) - 1)) : 0
  const urgency = 1 + o.speed * speed * (o.style === 'anime-rock' ? 1.35 : 1)
  const reach = o.stretch * (0.35 * span ** 2 + 12 * Math.max(0, span - o.span) ** 2)
  const movement = o.shift * (count > 0 ? shift + shift ** 2 : shift * 0.25)
  const crossing = (o.cross * cross + o.skip * skippedStrings) * (count > 0 ? 1 : 0.25)
  const rhythm = o.role === 'rhythm' ? (o.style === 'j-rock' ? 1.4 : 1.2) : 1
  // A ringing open string stands out in an otherwise high-position lead run.
  const openContrast =
    hand && count > 0 && o.role === 'lead' && !o.open && Boolean(hand.p.low) !== Boolean(p.low)
      ? 2 * o.timbre * Math.max(0, Math.max(hand.p.low, p.low) - 5)
      : 0
  const cost = (prev?.cost ?? 0) + p.local + reach + openContrast + urgency * (movement + rhythm * crossing)
  return { p, cost, prev, span, shift, cross, speed, skippedStrings, positionMin, positionMax }
}
function bestPath(frames: Frame[]) {
  let beam: Step[] = []
  for (const [i, f] of frames.entries()) {
    const count = contextLength(frames, i)
    // Keep alternatives even on identical open notes: their previous hand
    // positions may lead to very different costs a few notes later.
    const winners: Step[] = [],
      others: Step[] = []
    for (const p of f.choices) {
      const parents = f.continueGrip ? beam.filter((q) => q.p.key === p.key) : count < 0 ? [beam[0]] : beam
      if (!parents.length) continue
      const paths = parents.map((prev) => extend(prev, p, count, f))
      paths.sort((a, b) => a.cost - b.cost)
      winners.push(paths[0])
      if (count > 0) others.push(...paths.slice(1))
    }
    winners.sort((a, b) => a.cost - b.cost)
    if (winners.length < 32)
      winners.push(...others.sort((a, b) => a.cost - b.cost).slice(0, 32 - winners.length))
    beam = winners.slice(0, 32)
  }
  const path: Step[] = []
  for (let node: Step | undefined = beam[0]; node; node = node.prev) path.push(node)
  return path.reverse()
}

function sharedChoices(frames: Frame[], indices: number[]) {
  const maps = indices.map((i) => new Map(frames[i].choices.map((p) => [p.key, p])))
  return [...maps[0].keys()]
    .filter((key) => maps.every((m) => m.has(key)))
    .map((key) => maps.map((m) => m.get(key)!))
}

function bindStrums(frames: Frame[], patterns: Pattern[]) {
  const excluded = new Set<number>()
  for (const indices of strums(frames)) {
    for (const i of indices) excluded.add(i)
    const selected = indices.filter((i) => frames[i].inside)
    const blocked = indices.some((i, j) => !frames[i].inside || frames[i].reason || i !== indices[0] + j)
    const common = blocked ? [] : sharedChoices(frames, indices)
    if (!common.length) {
      const reason =
        selected.length !== indices.length ? '选区只覆盖部分连续扫弦' : '连续扫弦含受保护的拍位或无共用指型'
      for (const i of selected) {
        const f = frames[i]
        f.reason ||= reason
        f.choices = [f.old]
      }
    } else {
      indices.forEach((i, j) => {
        frames[i].choices = common.map((group) => group[j])
        frames[i].continueGrip = j > 0
        frames[i].pattern = '整段扫弦统一指型'
      })
    }
    patterns.push(
      pattern('strum', [selected[0]], selected.length, frames, common.length ? 'shared' : 'kept'),
    )
  }
  return excluded
}

// Each state carries one hand history per occurrence, but takes the same
// string/fret decision everywhere. Score the approaches and exits as well.
function synchronize(frames: Frame[], baseline: Step[], block: number[][]) {
  const starts = block[0]
  const counts = block.map((col) => col.map((i) => contextLength(frames, i)))
  type Joint = { tails: (Step | undefined)[]; cost: number }
  let beam: Joint[] = [{ tails: starts.map((i) => baseline[i - 1]), cost: 0 }]
  for (const [k, col] of block.entries()) {
    const next: Joint[] = []
    for (const choice of sharedChoices(frames, col)) {
      for (const state of beam) {
        let cost = state.cost
        const tails = col.map((i, j) => {
          const prev = state.tails[j]
          const step = extend(prev, choice[j], counts[k][j], frames[i])
          cost += step.cost - (prev?.cost ?? 0)
          return step
        })
        next.push({ tails, cost })
      }
    }
    beam = next.sort((a, b) => a.cost - b.cost).slice(0, 32)
  }
  for (const state of beam) {
    for (const [j, start] of starts.entries()) {
      let tail = state.tails[j]!
      const end = start + block.length
      const until = Math.min(frames.length, end + windowSize - 1, starts[j + 1] ?? Infinity)
      for (let i = end; i < until && !breakBefore(frames, i); i++) {
        tail = extend(tail, baseline[i].p, contextLength(frames, i), frames[i])
      }
      state.cost += tail.cost - state.tails[j]!.cost
    }
  }
  const winner = beam.sort((a, b) => a.cost - b.cost)[0]
  // Start the shared hand plan at the phrase boundary. An unrelated preceding
  // note should not turn the same riff's first finger into a different one.
  const segment = frames.slice(starts[0], starts[0] + block.length)
  const shapes: Shape[] = []
  let last = winner.tails[0]!
  for (let i = 0; i < block.length; i++) {
    shapes.push(last.p)
    last = last.prev!
  }
  const steps: Step[] = []
  shapes
    .reverse()
    .forEach((p, i) => steps.push(extend(steps.at(-1), p, contextLength(segment, i), segment[i])))
  const hand = positions(steps, segment)
  for (const [j, start] of starts.entries()) {
    let tail = winner.tails[j]!
    for (let k = block.length - 1; k >= 0; k--) {
      const f = frames[start + k]
      f.choices = [tail.p]
      f.sharedPosition = hand[k]
      f.pattern = '统一重复 riff 的弦品'
      tail = tail.prev!
    }
  }
}

function consistentPath(frames: Frame[], patterns: Pattern[]) {
  const excluded = bindStrums(frames, patterns)
  const blocks = riffBlocks(frames, excluded)
  const baseline = bestPath(frames)
  if (!blocks.length) return baseline
  for (const columns of blocks) {
    let run: number[][] = []
    function flush() {
      if (!run.length) return
      synchronize(frames, baseline, run)
      patterns.push(pattern('riff', run[0], run.length, frames, 'shared'))
      run = []
    }
    for (const col of columns) {
      if (sharedChoices(frames, col).length) {
        run.push(col)
        continue
      }
      flush()
      for (const i of col) {
        frames[i].choices = [frames[i].old]
        frames[i].reason ||= '重复 riff 的技巧或品位限制冲突，保留原位'
      }
      patterns.push(pattern('riff', col, 1, frames, 'conflict'))
    }
    flush()
  }
  // Re-search all unbound transitions against the selected common paths.
  return bestPath(frames)
}

function metrics(paths: Step[][]) {
  let cost = 0,
    shift = 0,
    cross = 0,
    effort = 0,
    skips = 0,
    maxChordSpan = 0
  const spans: number[] = []
  for (const path of paths) {
    cost += path.at(-1)?.cost ?? 0
    for (const t of path) {
      shift += t.shift
      cross += t.cross
      spans.push(t.span)
      skips += t.skippedStrings
      effort +=
        (1 + t.speed) *
        (1 +
          2 * t.shift +
          t.cross +
          2 * t.skippedStrings +
          0.35 * t.span ** 2 +
          0.5 * t.p.span ** 2 +
          0.4 * t.p.barre +
          0.6 * Math.max(0, t.p.fingers - 1))
      maxChordSpan = Math.max(maxChordSpan, t.p.span)
    }
  }
  const round = (v: number) => Math.round(v * 100) / 100
  return {
    difficultyScore: round((100 * effort) / Math.max(1, effort + 10 * spans.length)),
    skipCost: round(skips),
    cost: round(cost),
    shift: round(shift),
    cross: round(cross),
    averageSpan: round(mean(spans)),
    maxSpan: spans.reduce((a, b) => Math.max(a, b), 0),
    maxChordSpan,
  }
}

type Placement = Fingering & { position: number; finger: number | null }
type Guide = ReturnType<typeof where> & {
  pitch: number
  bpm: number
  role: string
  phrase?: string
  before: Placement
  after: Placement
  moved: boolean
  reason: string
}
function positions(path: Step[], frames: Frame[]) {
  const result: number[] = []
  for (let i = path.length - 1; i >= 0; i--) {
    const t = path[i]
    const next = i + 1 < path.length && !breakBefore(frames, i + 1) ? result[i + 1] : undefined
    result[i] = Math.max(
      t.positionMin,
      Math.min(t.positionMax, next ?? (t.p.low || Math.max(1, frames[i].options.target))),
    )
  }
  return result
}
function explain(a: Step, b: Step, f: Frame) {
  const reasons: string[] = f.pattern ? [f.pattern] : []
  if (a.span > b.span) reasons.push('乐句跨度 ' + a.span + ' → ' + b.span + ' 品')
  if (a.shift > b.shift) reasons.push('换把 ' + a.shift + ' → ' + b.shift + ' 品')
  if (a.skippedStrings > b.skippedStrings) reasons.push('减少跳弦')
  else if (a.cross > b.cross) reasons.push('缩短换弦距离')
  if (a.p.span > b.p.span) reasons.push('缩小和弦跨度')
  if (a.p.fingers > b.p.fingers) reasons.push('减少按弦手指')
  if (a.p.notes.some((p) => p.fret < f.options.min || p.fret > f.options.max)) reasons.push('满足品位限制')
  if (!reasons.length && b.p.local < a.p.local) {
    if (f.options.open && b.p.notes.some((p) => p.fret === 0)) reasons.push('优先使用空弦')
    else if (f.options.avoidHigh && a.p.high > 12 && b.p.high < a.p.high) reasons.push('减少高把位按弦')
    else reasons.push('更接近目标指型')
  }
  if (!reasons.length) reasons.push('衔接前后音的把位')
  if (b.skippedStrings > a.skippedStrings) reasons.push('需增加跳弦')
  if (b.shift > a.shift) reasons.push('此处多换把 ' + (b.shift - a.shift) + ' 品')
  return reasons.join('，')
}
// Pure analysis unless explicitly asked to apply. Keep sounding voices on their original strings.
export function plan(s: Score, r: Range, values: Partial<Options> = {}, apply = false) {
  const o = settings(values),
    track = scope(s, r)
  const profile = phrasing(s, r.track, o)
  const tempos = s.masterBars
    .flatMap((m) =>
      m.tempoAutomations.map((a) => ({
        tick: m.start + m.calculateDuration() * a.ratioPosition,
        bpm: a.value,
      })),
    )
    .sort((a, b) => a.tick - b.tick)
  const guide: Guide[] = []
  const patterns: Pattern[] = []
  const before: Step[][] = [],
    after: Step[][] = []
  type Issue = ReturnType<typeof where> & { reason: string; span?: number; fingers?: number }
  const skipped: Issue[] = [],
    warnings: Issue[] = []
  let changed = 0
  for (const st of track.staves) {
    if (st.isPercussion || !st.tuning.length) continue
    const beats = st.bars
      .flatMap((bar) => bar.voices.flatMap((v) => v.beats.filter((b) => b.notes.length)))
      .sort((a, b) => a.absolutePlaybackStart - b.absolutePlaybackStart)
    const locks = new Map<Beat, string>()
    let end = -Infinity,
      last: Beat | undefined,
      ring = false
    for (const b of beats) {
      const reason = protectedReason(b)
      if (reason) locks.set(b, reason)
      if (b.notes.some((n) => !n.isStringed || n.fret < 0 || n.string > st.tuning.length))
        locks.set(b, '弦号或品位异常')
      if (last && b.absolutePlaybackStart < end) {
        locks.set(last, '多声部重叠')
        locks.set(b, '多声部重叠')
      }
      if (ring && !locks.has(b)) locks.set(b, '延音保护')
      ring = b.isLetRing || b.notes.some((n) => n.isLetRing)
      if (b.absolutePlaybackStart + b.playbackDuration >= end) {
        last = b
        end = b.absolutePlaybackStart + b.playbackDuration
      }
    }
    const start = beats.findIndex((b) => b.voice.bar.index >= r.from - 1),
      stop = beats.findIndex((b) => b.voice.bar.index >= r.to)
    let tempoIndex = -1
    const frames: Frame[] =
      start < 0
        ? []
        : beats
            .slice(Math.max(0, start - windowSize + 1), stop < 0 ? undefined : stop + windowSize - 1)
            .map((b, i, all) => {
              while (
                tempoIndex + 1 < tempos.length &&
                tempos[tempoIndex + 1].tick <= b.absolutePlaybackStart
              )
                tempoIndex++
              const bar = b.voice.bar.index + 1
              const { opts, phrase } = profile(bar)
              return {
                ...build(
                  b,
                  bar >= r.from && bar <= r.to,
                  locks.get(b) || '',
                  opts,
                  tempos[tempoIndex]?.bpm ?? s.tempo,
                  phrase,
                ),
                interval: i
                  ? Math.max(1, b.absolutePlaybackStart - all[i - 1].absolutePlaybackStart)
                  : quarter,
              }
            })
    const path = consistentPath(frames, patterns)
    // Neighbouring notes inform the search, but only score the requested range.
    const original: Step[] = [],
      optimized: Step[] = []
    const selected = frames.filter((f) => f.inside)
    before.push(original)
    after.push(optimized)
    const hand = positions(path, frames).map((h, i) => frames[i].sharedPosition ?? h)
    const oldPath: Step[] = []
    frames.forEach((f, i) => oldPath.push(extend(oldPath.at(-1), f.old, contextLength(frames, i), f)))
    const oldHand = positions(oldPath, frames)
    frames.forEach((f, i) => {
      if (!f.inside) return
      const count = contextLength(selected, optimized.length)
      original.push(extend(original.at(-1), f.old, count, f))
      const current = extend(optimized.at(-1), path[i].p, count, f)
      optimized.push(current)
      const loc = where(f.beat)
      if (f.reason) skipped.push({ ...loc, reason: f.reason })
      if (current.span > o.span && current.span > (current.prev?.span ?? 0))
        warnings.push({
          ...loc,
          span: current.span,
          reason: '连续按弦跨度 ' + current.span + ' 品，需换把或保留原技巧',
        })
      if (
        f.old.span > o.span ||
        f.old.fingers > 4 ||
        new Set(f.old.notes.map((p) => p.string)).size < f.old.notes.length ||
        f.old.notes.some((p) => p.fret > o.max || p.fret < o.min)
      )
        warnings.push({
          ...loc,
          span: f.old.span,
          fingers: f.old.fingers,
          reason: '检查跨度、弦冲突、品位或手指数',
        })
      const chosen = path[i].p
      const left = assign(chosen.notes, chosen.groups, hand[i])
      const oldLeft = assign(f.old.notes, f.old.groups, oldHand[i])
      f.beat.notes.forEach((n, j) => {
        const moved = n.string !== chosen.notes[j].string || n.fret !== chosen.notes[j].fret
        const locked = n.leftHandFinger >= 0 ? n.leftHandFinger : null
        const suggest = !f.reason || (f.reason === '连音线' && !!f.sharedPosition && locked === null)
        guide.push({
          ...where(f.beat, j),
          pitch: n.realValue,
          bpm: f.bpm,
          role: f.options.role,
          phrase: f.phrase?.label,
          before: { ...f.old.notes[j], position: oldHand[i], finger: f.reason ? locked : oldLeft[j] },
          after: { ...chosen.notes[j], position: hand[i], finger: suggest ? left[j] : locked },
          moved,
          reason: f.reason || (moved ? explain(oldPath[i], path[i], f) : ''),
        })

        const p = path[i].p.notes[j]
        if (n.string !== p.string || n.fret !== p.fret) {
          changed++
          if (apply) {
            const value = n.realValue
            Object.assign(n, p)
            check(n.realValue === value, '候选音高异常')
          }
        }
      })
    })
  }
  check(before.length, '该音轨没有可优化的弦乐谱')
  return {
    range: r,
    options: o,
    changed,
    guide,
    patterns,
    before: metrics(before),
    after: metrics(after),
    skipped,
    warnings,
  }
}
export type Report = ReturnType<typeof plan>
export function selectTracks(s: Score, selector: string) {
  if (selector === 'all') {
    const ids = s.tracks
      .filter((t) => {
        const program = t.playbackInfo.program
        const name = t.name
        return (
          t.staves.some((st) => !st.isPercussion && st.tuning.length >= 5) &&
          !/bass|vocal|drums?|人声|贝斯|ベース|acoustic|classical/i.test(name) &&
          ((program >= 26 && program <= 31) ||
            /(electric|rhythm|lead|distorted|overdrive)\s*(guitar|gtr)|电吉他|主音吉他|节奏吉他|エレキ/i.test(
              name,
            ))
        )
      })
      .map((t) => t.index)
    check(ids.length, '未识别到电吉他，请用 --track 指定音轨')
    return ids
  }
  check(/^\d+(,\d+)*$/.test(selector), '音轨格式如 0、0,1 或 all')
  const ids = selector.split(',').map(Number)
  check(ids.every((i) => !!s.tracks[i]) && new Set(ids).size === ids.length, '音轨不存在或重复')
  return ids
}
export function planTracks(
  s: Score,
  r: Range,
  values: Partial<Options>,
  apply: boolean,
  selector = String(r.track),
) {
  const ids = selectTracks(s, selector)
  const opts = settings(values)
  check(
    opts.phrases.every((p) => ids.includes(p.track)),
    '乐句指向未选择的音轨',
  )
  const tracks = ids.map((track) => plan(s, { ...r, track }, opts, apply))
  return tracks.length === 1 ? tracks[0] : { changed: sum(tracks.map((t) => t.changed)), tracks }
}
export type Optimization = ReturnType<typeof planTracks>
