import {
  compare,
  check,
  edit,
  load,
  json,
  parse,
  roundtrip,
  scope,
  type Score,
  type Range,
  type Edit,
} from './score'
import { planTracks, type Options } from './optimizer'
import { validate } from '../skills/guitar-fingering-optimizer/scripts/validate'
export type Action =
  | { action: 'optimize'; range: Range; options: Options; all?: boolean }
  | { action: 'restore'; range: Range }
  | { action: 'edit'; edit: Edit }
  | { action: 'export' }
function restore(s: Score, original: Score, r: Range) {
  const a = scope(s, r),
    b = scope(original, r)
  check(a.staves.length === b.staves.length, '原谱音轨不匹配')
  for (const staff of a.staves) {
    const old = b.staves[staff.index]
    check(
      JSON.stringify(staff.tuning) === JSON.stringify(old.tuning) && staff.capo === old.capo,
      '调弦不一致',
    )
    for (let i = r.from - 1; i < r.to; i++) {
      const bar = old.bars[i]
      bar.staff = staff
      staff.bars[i] = bar
    }
  }
  // IDs are scoped to a score. Renumber spliced objects before serializing relationships.
  let id = 0
  for (const t of s.tracks)
    for (const st of t.staves)
      for (const bar of st.bars) {
        bar.id = id++
        for (const v of bar.voices) {
          v.id = id++
          for (const x of v.beats) {
            x.id = id++
            for (const n of x.notes) {
              n.id = id++
              for (const key of [
                'tieOrigin',
                'tieDestination',
                'hammerPullOrigin',
                'hammerPullDestination',
                'slideTarget',
                'slideOrigin',
                'slurOrigin',
                'slurDestination',
              ] as const) {
                const linked = n[key]
                if (!linked) continue
                const old = linked.beat.voice
                const beat = st.bars[old.bar.index]?.voices[old.index]?.beats[linked.beat.index]
                if (beat === linked.beat) continue
                const match = beat?.notes.find(
                  (q) => q.string === linked.string && q.realValue === linked.realValue,
                )
                check(match, '跨小节技巧无法恢复，请扩大恢复范围')
                n[key] = match
              }
            }
          }
        }
      }
  const result = parse(json(s))
  const diff = compare(original, result)
  check(
    !diff.changes.some((c) => c.track === r.track && c.bar >= r.from && c.bar <= r.to),
    '恢复后弦品不匹配',
  )
  return result
}
export function revision(data: Uint8Array, original: Uint8Array, op: Action) {
  let s = load(data)
  let report
  if (op.action === 'optimize')
    report = planTracks(s, op.range, op.options, true, op.all ? 'all' : undefined)
  else if (op.action === 'edit') s = edit(s, op.edit)
  else if (op.action === 'restore') s = restore(s, load(original), op.range)
  else check(op.action === 'export', '无效操作')
  const result = roundtrip(s)
  const rt = result.report
  check(
    rt.valid && !rt.changes.length,
    'GP7 往返验证失败 ' + (rt.errors.slice(0, 3).join(' / ') || '指法变化'),
  )
  if (report) {
    const validation = validate(load(data), result.score, report)
    check(
      validation.valid && validation.changes.length === report.changed,
      '优化未通过验证 ' + validation.errors.slice(0, 3).join(' / '),
    )
  }
  return { bytes: result.bytes, report, warnings: rt.warnings }
}
