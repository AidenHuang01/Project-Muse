import { auditPatterns } from './patterns'
import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { planTracks, selectTracks, type Optimization } from './optimizer'
import { validate } from './validate'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  check,
  scope,
  edit,
  excerpt,
  inspect,
  json,
  load,
  parse,
  readable,
  roundtrip,
  type Score,
  type Edit,
} from './score'
const read = (path: string, bytes = readFileSync(path)) =>
  path.endsWith('.json') ? parse(bytes.toString('utf8')) : load(bytes)
const print = (v: unknown) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2))
function main() {
  const {
    positionals: [cmd, input, other],
    values: v,
  } = parseArgs({
    allowPositionals: true,
    options: {
      track: { type: 'string' },
      bars: { type: 'string' },
      patterns: { type: 'boolean' },
      out: { type: 'string' },
      text: { type: 'boolean' },
      adapt: { type: 'boolean' },
      options: { type: 'string' },
      report: { type: 'string' },
    },
  })
  check(
    input,
    'tab inspect|tracks|read|model|edit|export|diff|validate|analyze|optimize FILE [FILE] [--track 0|0,1|all --bars 1-8 --text --out NEW.gp]',
  )
  const source = readFileSync(input)
  const s = read(input, source)
  const [from, to = from] = (v.bars ?? '1-' + s.masterBars.length).split('-').map(Number)
  check(!v.bars || /^\d+(-\d+)?$/.test(v.bars), '范围格式如 1-8')
  const r = { track: Number(v.track ?? 0), from, to }
  const save = (data: Uint8Array | string) => {
    check(v.out, '请用 --out 指定新文件')
    writeFileSync(v.out, data, { flag: 'wx' })
  }
  const output = (obj: unknown) =>
    v.out ? save(typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)) : print(obj)
  function write(result: Score, allowChange = false, optimization?: Optimization) {
    const { bytes, report, score } = roundtrip(result),
      actual = validate(s, score, optimization)
    const ok =
      report.valid &&
      !report.changes.length &&
      (allowChange || actual.valid) &&
      (!optimization || actual.changes.length === optimization.changed)
    const { changes, ...info } = actual
    const data = {
      source: optimization
        ? {
            name: basename(input),
            sha256: createHash('sha256').update(source).digest('hex'),
          }
        : undefined,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      accepted: ok,
      roundtrip: report,
      validation: info,
      changed: changes.length,
      optimization,
    }
    if (ok) {
      check(v.out?.endsWith('.gp'), '需要 --out NEW.gp')
      if (v.report)
        check(
          resolve(v.report).toLowerCase() !== resolve(v.out!).toLowerCase() && !existsSync(v.report),
          '报告路径与输出相同或文件已存在',
        )
      save(bytes)
    }
    if (v.report) writeFileSync(v.report, JSON.stringify(data, null, 2), { flag: 'wx' })
    print(data)
    if (!ok) process.exitCode = 2
  }
  switch (cmd) {
    case 'analyze':
    case 'optimize': {
      const opts = v.options ? JSON.parse(readFileSync(v.options, 'utf8').replace(/^\uFEFF/, '')) : {}
      check(!v.adapt, '指法优化禁止改编')
      if (cmd === 'analyze') return output(planTracks(s, r, opts, false, v.track))
      const copy = read(input, source),
        result = planTracks(copy, r, opts, true, v.track)
      return write(copy, false, result)
    }
    case 'inspect':
      return output(inspect(s))
    case 'tracks':
      return output(inspect(s).tracks)
    case 'read':
      return output(v.text ? readable(s, r) : excerpt(s, r))
    case 'model':
      return output(json(s))
    case 'diff':
    case 'validate': {
      const candidate = read(other)
      const report = validate(s, candidate)
      if (v.track || v.bars || v.patterns) {
        const ids = v.track ? selectTracks(s, v.track) : s.tracks.map((t) => t.index)
        scope(s, { ...r, track: ids[0] })
        if (v.patterns && report.valid) {
          for (const track of ids) report.errors.push(...auditPatterns(s, candidate, { track, from, to }))
          if (report.errors.length) report.valid = false
        }
        if (report.changes.some((c) => !ids.includes(c.track) || c.bar < from || c.bar > to)) {
          report.valid = false
          report.errors.push('指定范围以外的改动')
        }
      }
      if (cmd === 'validate' && !report.valid) process.exitCode = 2
      return output(report)
    }
    case 'export':
      return write(s, true)
    case 'edit': {
      const ops = JSON.parse(readFileSync(other, 'utf8').replace(/^\uFEFF/, '')) as Edit[]
      check(Array.isArray(ops), '修改文件必须是 JSON 数组')
      return write(ops.reduce(edit, parse(json(s))), v.adapt)
    }
    default:
      throw Error('未知命令 ' + cmd)
  }
}
try {
  main()
} catch (e) {
  console.error(String(e))
  process.exitCode = 1
}
