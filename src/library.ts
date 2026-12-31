import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { importer, Settings } from '@coderline/alphatab'
import { compare, load } from './score'
import { revision, type Action } from './revision'
import { recordings } from './takes'
import { reviewRequest } from './review/api'

const root = process.env.MUSE_LIBRARY || '.library'
const gp = /\.gp[34578x]?$/i
function catalog() {
  mkdirSync(root, { recursive: true })
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[a-f0-9-]+$/.test(d.name))
    .flatMap((d) => {
      const dir = join(root, d.name)
      if (!existsSync(join(dir, 'info.json'))) return []
      const versions = readdirSync(dir, { withFileTypes: true })
        .filter((f) => f.isFile() && gp.test(f.name))
        .map((f) => ({ name: f.name, time: statSync(join(dir, f.name)).mtimeMs }))
        .sort((a, b) => a.time - b.time)
      const original = versions.find((v) => v.name.startsWith('original.'))
      return original
        ? [
            {
              id: d.name,
              title: String(JSON.parse(readFileSync(join(dir, 'info.json'), 'utf8')).title),
              versions: [original, ...versions.filter((v) => v !== original)],
            },
          ]
        : []
    })
    .sort((a, b) => b.versions[0].time - a.versions[0].time)
}
export type Song = ReturnType<typeof catalog>[number]
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export async function library(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  const reply = (obj: unknown) => res.end(JSON.stringify(obj))
  try {
    if (
      !/^127\.0\.0\.1(:\d+)?$|^localhost(:\d+)?$/.test(req.headers.host || '') ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
    )
      throw Error('仅支持本地访问')
    const u = new URL(req.url!, 'http://localhost')
    if (req.method === 'GET' && u.pathname === '/recordings') {
      await recordings(root, req, res, u)
      return
    }
    const songs = u.pathname === '/recordings' ? [] : catalog()
    if (req.method === 'GET' && u.pathname === '/songs') {
      reply(songs)
      return
    }
    const song = songs.find((s) => s.id === u.searchParams.get('id'))
    const file = song?.versions.find((v) => v.name === u.searchParams.get('file'))
    if (req.method === 'GET' && u.pathname === '/review') {
      reply(await reviewRequest(root, u, song, file))
      return
    }
    const read = () => readFileSync(join(root, song!.id, file!.name))
    if (song && file && u.pathname === '/diff') {
      const dir = join(root, song.id)
      const path = join(dir, file.name + '.json')
      const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
      const data = read()
      const report = saved?.accepted && saved.sha256 === digest(data) ? saved.optimization : null
      const current = load(data)
      const original = song.versions[0]
      const diff = compare(load(readFileSync(join(dir, original.name))), current)
      let preview = null
      if (report) {
        // Old reports didn't store the input. Only accept the preceding version
        // if the score comparison and number of changed fingerings agree.
        const input = saved.source
          ? song.versions.find((v) => v.name === saved.source.name)
          : song.versions[song.versions.indexOf(file) - 1]
        if (input && input !== file) {
          const bytes = readFileSync(join(dir, input.name))
          if (!saved.source || digest(bytes) === saved.source.sha256) {
            const prior = input === original ? diff : compare(load(bytes), current)
            if (
              prior.valid &&
              prior.changes.length === report.changed &&
              prior.changes.every((c) => c.before && c.after && c.before[2] === c.after[2])
            ) {
              preview = { name: input.name, diff: prior }
            }
          }
        }
      }
      reply({ diff, report, preview })
      return
    }
    if (req.method === 'GET' && song && file) {
      if (u.searchParams.has('v') && file.time !== Number(u.searchParams.get('v')))
        throw Error('乐谱文件已更改，请刷新后重试')
      res.setHeader('Content-Type', 'application/octet-stream')
      res.end(read())
      return
    }
    if (req.method !== 'POST' || !req.headers['x-muse']) throw Error('请求无效')
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      if ((size += c.length) > 64 * 1024 * 1024) throw Error('文件超过 64 MB')
      chunks.push(c)
    }
    const data = Buffer.concat(chunks)
    if (u.pathname === '/review') {
      reply(await reviewRequest(root, u, song, file, data))
      return
    }
    if (u.pathname === '/recordings') {
      await recordings(root, req, res, u, data)
      return
    }
    if (u.pathname === '/import') {
      const name = u.searchParams.get('name') || ''
      if (!gp.test(name)) throw Error('需要 Guitar Pro 文件')
      const score = importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(data), new Settings())
      if (!score.tracks.length) throw Error('乐谱无音轨')
      const id = randomUUID(),
        dir = join(root, id)
      mkdirSync(dir)
      writeFileSync(join(dir, 'original' + name.match(gp)![0]), data, { flag: 'wx' })
      writeFileSync(join(dir, 'info.json'), JSON.stringify({ title: score.title || name }), { flag: 'wx' })
      reply({ id })
      return
    }
    if (song && file && u.pathname === '/revise') {
      if (file.time !== Number(u.searchParams.get('v'))) throw Error('文件已修改，请重新加载')
      const dir = join(root, song.id)
      const op: Action = JSON.parse(data.toString())
      const input = read()
      const { bytes, report, warnings } = revision(
        input,
        readFileSync(join(dir, song.versions[0].name)),
        op,
      )
      if (op.action === 'export') {
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(bytes)
        return
      }
      const name = op.action + '-' + Date.now() + '.gp'
      writeFileSync(join(dir, name), bytes, { flag: 'wx' })
      if (report)
        writeFileSync(
          join(dir, name + '.json'),
          JSON.stringify({
            accepted: true,
            source: { name: file.name, sha256: digest(input) },
            sha256: digest(bytes),
            optimization: report,
          }),
          { flag: 'wx' },
        )
      reply({ name, report, warnings })
      return
    }
    throw Error('找不到版本')
  } catch (e) {
    res.statusCode = 400
    reply({ error: String(e) })
  }
}
