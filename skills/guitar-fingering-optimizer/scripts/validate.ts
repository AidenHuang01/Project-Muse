import { auditPatterns } from './patterns'
import { compare, type Score, type Change } from './score'
import type { Optimization } from './optimizer'

// Check the precise edits against the search result, even when GP7 reorders
// chord notes. A matching count alone would miss changes on other tracks.
export function validate(a: Score, b: Score, report?: Optimization) {
  const actual = compare(a, b)
  if (!report) return actual
  const rows = 'tracks' in report ? report.tracks : [report]
  if (actual.valid) {
    for (const row of rows) actual.errors.push(...auditPatterns(a, b, row.range))
    if (actual.errors.length) actual.valid = false
  }
  const key = (
    x: Pick<Change, 'track' | 'staff' | 'bar' | 'voice' | 'beat'>,
    before: number[] | null,
    after: number[] | null,
  ) => JSON.stringify([x.track, x.staff, x.bar, x.voice, x.beat, before, after])
  const expected = rows
    .flatMap((t) =>
      t.guide
        .filter((x) => x.moved)
        .map((x) =>
          key(x, [x.before.string, x.before.fret, x.pitch], [x.after.string, x.after.fret, x.pitch]),
        ),
    )
    .sort()
  const found = actual.changes.map((x) => key(x, x.before, x.after)).sort()
  if (
    found.length !== report.changed ||
    found.length !== expected.length ||
    expected.some((v, i) => found[i] !== v)
  ) {
    actual.valid = false
    actual.errors.push('实际改动与优化方案不一致')
  }
  return actual
}
