import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, load } from '../score'
import { reviewFile } from './files'
import type { Review, ReviewOptions } from './index'
import type { Song } from '../library'

export type ScoreLink = { songId: string; version: string; modified: number; title: string }
export type FigureLoop = { startTick: number; endTick: number; beat: number; count: number }
export type Rehearsal = {
  source: ScoreLink
  track: number
  from: number
  to: number
  bpm?: number
  figure?: FigureLoop
}
export type SavedReview = Review & {
  name: string
  savedAt: string
  reference?: ScoreLink
  options: ReviewOptions
}
export type ScoreMeta = { bars: number; tracks: { index: number; name: string }[] }
const active = new Set<string>()
const filename = /^\d{13}-[a-f0-9-]{36}\.json$/

export async function reviewRequest(
  root: string,
  url: URL,
  song?: Song,
  file?: Song['versions'][number],
  body?: Buffer,
) {
  const take = url.searchParams.get('take')
  const readScore = () => {
    check(
      song && file && file.time === Number(url.searchParams.get('v')),
      '乐谱版本已更改，请重新打开录音库',
    )
    return load(readFileSync(join(root, song.id, file.name)))
  }
  if (!take && !body) {
    const score = readScore()
    return {
      bars: score.masterBars.length,
      tracks: score.tracks
        .filter((t) => t.staves.some((s) => s.tuning.length && !s.isPercussion))
        .map((t) => ({ index: t.index, name: t.name || '音轨 ' + (t.index + 1) })),
    } satisfies ScoreMeta
  }
  check(take && /^[a-f0-9-]{36}$/.test(take), '无效录音编号')
  const folder = join(root, 'recordings', take)
  const dir = join(folder, 'reviews')
  const notes = join(folder, 'notes.json')
  check(existsSync(notes), '尚未转谱或录音已移除')
  if (!body) {
    if (url.searchParams.has('wave')) {
      const wav = readFileSync(join(folder, 'guitar.wav'))
      const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2)
      const peaks = new Array<number>(1000).fill(0)
      for (let i = 0; i < pcm.length; i++) {
        const j = Math.floor((i * peaks.length) / pcm.length)
        peaks[j] = Math.max(peaks[j], Math.abs(pcm[i]))
      }
      return peaks
    }
    const name = url.searchParams.get('name')
    if (name) {
      check(filename.test(name), '复盘文件名无效')
      return JSON.parse(readFileSync(join(dir, name), 'utf8')) as SavedReview
    }
    return existsSync(dir)
      ? readdirSync(dir)
          .filter((n) => filename.test(n))
          .sort()
          .reverse()
      : []
  }
  check(!active.has(take), '这条录音正在分析，请稍后再试')
  check(body.length < 4096, '分析参数过长')
  const options: ReviewOptions = JSON.parse(body.toString('utf8'))
  check(options && typeof options === 'object' && !Array.isArray(options), '无效的分析参数')
  active.add(take)
  try {
    const score = url.searchParams.has('id') ? readScore() : undefined
    const report = await reviewFile(notes, score, options)
    const now = new Date()
    const name = now.getTime() + '-' + randomUUID() + '.json'
    const result: SavedReview = {
      ...report,
      name,
      savedAt: now.toISOString(),
      options,
      reference:
        song && file
          ? { songId: song.id, version: file.name, modified: file.time, title: song.title }
          : undefined,
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, name), JSON.stringify(result, null, 2), { flag: 'wx' })
    return result
  } finally {
    active.delete(take)
  }
}
