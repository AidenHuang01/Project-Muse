import { check, scope, type Score } from './score'
import presets from '../config/presets.json'

export type Phrase = {
  track: number
  from: number
  to: number
  label: string
  lock?: boolean
  target?: number
  role?: string
  open?: boolean
  style?: string
}
export const defaults = {
  difficulty: 'intermediate',
  role: 'auto',
  style: 'j-rock',
  min: 0,
  target: 5,
  open: false,
  avoidHigh: true,
  keep: true,
  cross: 3,
  change: 1,
  timbre: 0.5,
  openWeight: 1,
  ...presets.intermediate,
  phrases: [] as Phrase[],
}
export type Options = typeof defaults
function checkStyle(o: { role: string; style: string }) {
  check(['auto', 'lead', 'rhythm'].includes(o.role), '声部角色无效')
  check(['j-pop', 'j-rock', 'anime-rock'].includes(o.style), '风格无效')
}
export function settings(values: Partial<Options> = {}) {
  check(values && typeof values === 'object' && !Array.isArray(values), '参数应为 JSON 对象')
  const d = values.difficulty ?? defaults.difficulty
  check(Object.hasOwn(presets, d), '难度无效')
  const o = { ...defaults, ...presets[d as keyof typeof presets], ...values }
  for (const [k, x] of Object.entries(o)) {
    check(
      Object.hasOwn(defaults, k) &&
        typeof x === typeof defaults[k as keyof Options] &&
        (typeof x !== 'number' || (Number.isFinite(x) && x >= 0 && x <= 100)),
      '参数无效 ' + k,
    )
  }
  checkStyle(o)
  check(
    [o.min, o.max, o.span, o.target].every(Number.isInteger) &&
      o.min <= o.max &&
      o.max <= 36 &&
      o.target <= 36 &&
      o.span <= 36,
    '品位或跨度无效',
  )
  check(Array.isArray(o.phrases), '乐句必须是数组')
  for (const f of o.phrases) {
    check(
      f &&
        typeof f.label === 'string' &&
        f.label.trim() &&
        Object.keys(f).every((k) =>
          ['track', 'from', 'to', 'label', 'lock', 'target', 'role', 'open', 'style'].includes(k),
        ),
      '乐句字段或名称无效',
    )
    check(
      [f.track, f.from, f.to].every(Number.isInteger) && f.track >= 0 && f.from >= 1 && f.from <= f.to,
      '乐句范围无效',
    )
    checkStyle({ ...o, ...f })
    check(
      [f.lock, f.open].every((x) => x === undefined || typeof x === 'boolean') &&
        (f.target === undefined || (Number.isInteger(f.target) && f.target >= 0 && f.target <= 36)),
      '乐句参数无效',
    )
  }
  return o
}
export function phrasing(s: Score, track: number, o: Options) {
  const map = new Map<number, Phrase>()
  for (const f of o.phrases) {
    scope(s, f)
    if (f.track !== track) continue
    for (let i = f.from; i <= f.to; i++) {
      check(!map.has(i), '同轨乐句范围重叠')
      map.set(i, f)
    }
  }
  const role =
    o.role === 'auto'
      ? /rhythm|backing|节奏|伴奏|リズム/i.test(s.tracks[track].name)
        ? 'rhythm'
        : 'lead'
      : o.role
  return (bar: number) => {
    const phrase = map.get(bar)
    const opts = { ...o, ...phrase, role: phrase?.role && phrase.role !== 'auto' ? phrase.role : role }
    return { phrase, opts }
  }
}
