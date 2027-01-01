import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { check, load } from '../score'
import { reviewFile } from './files'
import type { Review, ReviewOptions } from './index'

function readable(report: Review) {
  const { activity: a, comparison: c, warnings } = report
  const lines = [
    [
      a.attacks + ' 个起音',
      a.notesPerSecond && a.notesPerSecond + ' 音/秒',
      a.conditionalBpm && '每拍 ' + a.subdivision + ' 音时约 ' + a.conditionalBpm + ' BPM',
    ]
      .filter(Boolean)
      .join(' · '),
  ]
  if (c?.reliable) {
    if (c.segments.length > 1)
      for (const s of c.segments)
        lines.push(
          [
            '第 ' + s.pass + ' 段',
            (s.startMs / 1000).toFixed(2) + '–' + (s.endMs / 1000).toFixed(2) + ' s',
            s.complete === true ? '完整循环' : s.complete === false ? '部分循环' : '连续播放',
            s.bpm && s.bpm + ' BPM',
            '命中 ' + s.hits + '/' + s.targets,
            s.timed > 0 && '起音偏差中位数 ' + s.medianAbsMs + ' ms',
            '未配对 ' + s.extraCount,
          ]
            .filter(Boolean)
            .join(' · '),
        )
    for (const f of c.figures)
      lines.push(
        [
          c.passes > 1 && '第 ' + f.pass + ' 段',
          '小节 ' + f.bar + '–' + f.toBar,
          '每拍 ' + f.slots.length + ' 音 × ' + f.count,
          f.bpm + ' BPM',
          f.firstBpm && f.lastBpm && f.firstBpm + ' → ' + f.lastBpm + ' BPM',
          f.slots.map((s) => s.target + ' ' + s.hits + '/' + f.count).join(' / '),
        ]
          .filter(Boolean)
          .join(' · '),
      )
    lines.push(
      [
        c.score,
        c.trackName,
        c.mode === 'free' ? '自由演奏' : '跟谱',
        c.bpm && c.bpm + ' BPM',
        '音高命中 ' + c.hits + '/' + c.targets,
        '不符 ' + c.wrong,
        '未检出 ' + c.missed,
        '待确认 ' + c.uncertain,
        '额外起音 ' + c.extra.length,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    for (const b of c.bars)
      lines.push(
        [
          c.passes > 1 && '第 ' + b.pass + ' 段',
          '小节 ' + b.bar,
          b.startMs !== undefined && (b.startMs / 1000).toFixed(2) + 's',
          b.bpm && b.bpm + ' BPM',
          '命中 ' + b.hits + '/' + b.targets,
          b.timed > 0 && '偏差中位数 ' + b.medianAbsMs + ' ms',
        ]
          .filter(Boolean)
          .join(' · '),
      )
  }
  return [...lines, ...warnings].join('\n')
}

export async function reviewCommand(args: string[]) {
  const { positionals, values: v } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      track: { type: 'string' },
      bars: { type: 'string' },
      seconds: { type: 'string' },
      mode: { type: 'string' },
      latency: { type: 'string' },
      subdivision: { type: 'string' },
      text: { type: 'boolean' },
      out: { type: 'string' },
    },
  })
  const [file, gp] = positionals
  check(
    file && positionals.length <= 2,
    'tab review TAKE_DIR|notes.json [song.gp] [--track 0 --bars 1-4 --seconds 0-10 --mode auto|free|playback --latency 0 --subdivision 4 --text --out report.json]',
  )
  const options: ReviewOptions = { mode: v.mode as ReviewOptions['mode'] }
  if (v.track !== undefined) options.track = Number(v.track)
  if (v.latency !== undefined) options.latencyMs = Number(v.latency)
  if (v.subdivision !== undefined) options.subdivision = Number(v.subdivision)
  if (v.bars !== undefined) {
    check(/^\d+(-\d+)?$/.test(v.bars), '小节格式如 1-4')
    const [from, to = from] = v.bars.split('-').map(Number)
    Object.assign(options, { from, to })
  }
  if (v.seconds !== undefined) {
    check(/^\d+(\.\d+)?-\d+(\.\d+)?$/.test(v.seconds), '秒数格式如 1.5-8')
    const [start, end] = v.seconds.split('-').map(Number)
    options.startMs = Math.round(start * 1000)
    options.endMs = Math.round(end * 1000)
  }
  const path = statSync(file).isDirectory() ? join(file, 'notes.json') : file
  const report = await reviewFile(path, gp ? load(readFileSync(gp)) : undefined, options)
  const output = v.text ? readable(report) : JSON.stringify(report, null, 2)
  if (v.out) writeFileSync(v.out, output + '\n', { flag: 'wx' })
  else console.log(output)
}
