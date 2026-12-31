import { randomUUID } from 'node:crypto'
import {
  createReadStream,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { detectNotes, draftGp, suggestTab } from './transcribe'

export type RecordedLoop = { startTick: number; endTick: number }
export type Reference = {
  songId?: string
  version?: string
  modified?: number
  range?: { from: number; to: number }
  title: string
  track: number
  trackName: string
  speed: number
  startTick: number
  positions: { ms: number; tick: number; playing: boolean; seek?: boolean; loop?: RecordedLoop | null }[]
}
export type TakeSettings = {
  bpm: number
  tuning: number[]
  reference?: Reference
}
export type Take = {
  id: string
  recordedAt: string
  durationMs: number
  sampleRate: number
  title: string
  bpm: number
  notes?: number
  tabNotes?: number
  warning?: string
}

const processing = new Set<string>()
export async function recordings(
  root: string,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  body?: Buffer,
) {
  const dir = join(root, 'recordings')
  const reply = (data: unknown) => res.end(JSON.stringify(data))
  const id = url.searchParams.get('id')
  if (id && !/^[a-f0-9-]{36}$/.test(id)) throw Error('无效录音编号')
  const read = (id: string): Take => {
    const base = join(dir, id)
    const take: Take = JSON.parse(readFileSync(join(base, 'recording.json'), 'utf8'))
    const result = join(base, 'summary.json')
    return existsSync(result) ? { ...take, ...JSON.parse(readFileSync(result, 'utf8')) } : take
  }
  if (req.method === 'GET') {
    if (!id) {
      if (!existsSync(dir)) return reply([])
      return reply(
        readdirSync(dir, { withFileTypes: true })
          .flatMap((d) => {
            if (!d.isDirectory() || !/^[a-f0-9-]{36}$/.test(d.name)) return []
            try {
              return [read(d.name)]
            } catch {
              return []
            }
          })
          .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)),
      )
    }
    const name = url.searchParams.get('file') ?? ''
    const type =
      name === 'guitar.wav'
        ? 'audio/wav'
        : name === 'notes.json'
          ? 'application/json'
          : name === 'draft.gp'
            ? 'application/octet-stream'
            : null
    if (!type) throw Error('无效文件名')
    const file = join(dir, id, name)
    const length = statSync(file).size
    let start = 0,
      end = length - 1
    if (req.headers.range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
      if (match) {
        start = Number(match[1])
        if (match[2]) end = Math.min(end, Number(match[2]))
      }
      if (!match || start > end) {
        res.statusCode = 416
        res.setHeader('Content-Range', 'bytes */' + length)
        return res.end()
      }
      res.statusCode = 206
      res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length)
    }
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Content-Type', type)
    res.setHeader('Content-Length', end - start + 1)
    createReadStream(file, { start, end })
      .on('error', () => res.destroy())
      .pipe(res)
    return
  }
  if (req.method !== 'POST' || !body) throw Error('请求无效')
  if (!id) {
    // The first line holds recording settings and the optional playback clock.
    const split = body.indexOf(10)
    if (split < 1 || split > 1024 * 1024) throw Error('录音信息不完整')
    const settings: TakeSettings = JSON.parse(body.toString('utf8', 0, split))
    const { bpm, tuning, reference } = settings
    if (
      !Number.isInteger(bpm) ||
      bpm < 30 ||
      bpm > 300 ||
      !Array.isArray(tuning) ||
      tuning.length < 4 ||
      tuning.length > 8 ||
      !tuning.every((n) => Number.isInteger(n) && n >= 12 && n <= 99)
    )
      throw Error('请检查速度和调弦')
    const wav = body.subarray(split + 1)
    const rate = wav.readUInt32LE(24)
    if (
      wav.length <= 44 ||
      wav.length % 2 ||
      rate < 8000 ||
      rate > 192000 ||
      wav.length - 44 > rate * 2 * 601 ||
      wav.toString('ascii', 0, 4) !== 'RIFF' ||
      wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
      wav.readUInt16LE(20) !== 1 ||
      wav.readUInt16LE(22) !== 1 ||
      wav.readUInt16LE(34) !== 16 ||
      wav.toString('ascii', 36, 40) !== 'data' ||
      wav.readUInt32LE(40) !== wav.length - 44
    )
      throw Error('录音 WAV 无效')
    const take: Take = {
      id: randomUUID(),
      title: String(reference?.title || '自由练习').slice(0, 120),
      recordedAt: new Date().toISOString(),
      durationMs: Math.round(((wav.length - 44) * 500) / rate),
      sampleRate: rate,
      bpm,
    }
    const base = join(dir, take.id)
    mkdirSync(dir, { recursive: true })
    mkdirSync(base)
    writeFileSync(join(base, 'guitar.wav'), wav, { flag: 'wx' })
    writeFileSync(join(base, 'session.json'), JSON.stringify(settings), { flag: 'wx' })
    writeFileSync(join(base, 'recording.json'), JSON.stringify(take), { flag: 'wx' })
    return reply(take)
  }
  const take = read(id)
  if (take.notes !== undefined) return reply(take)
  if (processing.has(id)) throw Error('正在转谱，请稍后查看')
  processing.add(id)
  try {
    const base = join(dir, id)
    const settings: TakeSettings = JSON.parse(readFileSync(join(base, 'session.json'), 'utf8'))
    const wav = readFileSync(join(base, 'guitar.wav'))
    const notes = await detectNotes(
      new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2),
      take.sampleRate,
    )
    suggestTab(notes, settings.tuning)
    let tabNotes = 0,
      offsetMs: number | undefined,
      warning: string | undefined
    try {
      const draft = draftGp(
        notes,
        settings.tuning,
        take.bpm,
        take.recordedAt.slice(0, 19).replace('T', ' '),
      )
      if (draft) {
        writeFileSync(join(base, 'draft.gp'), draft.bytes)
        tabNotes = draft.count
        offsetMs = draft.offsetMs
        if (tabNotes < notes.length) warning = '部分音超出指板或落在同一网格，完整结果见 JSON。'
      } else
        warning = notes.length ? '音高超出调弦范围，已保留 JSON。' : '没有检测到稳定的单音，录音已保存。'
    } catch (e) {
      warning = 'GP 草谱生成失败，已保留 WAV 和 JSON。' + String(e)
    }
    const summary = { notes: notes.length, tabNotes, warning }
    writeFileSync(
      join(base, 'notes.json'),
      JSON.stringify(
        {
          ...take,
          ...settings,
          tabNotes,
          offsetMs,
          format: 'muse-monophonic-v1',
          tuningOrder: 'high-to-low sounding MIDI, string 1 is highest',
          notes,
        },
        null,
        2,
      ),
    )
    writeFileSync(join(base, 'summary.json'), JSON.stringify(summary))
    return reply({ ...take, ...summary })
  } finally {
    processing.delete(id)
  }
}
