import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { fixture } from './fixture'
import { gp } from '../src/score'
import { wavHeader } from '../src/capture'
import type { SavedReview } from '../src/review/api'
const headers = { 'x-muse': '1' }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function sample(request: APIRequestContext, withClock = false, secondTrack = false) {
  const bar = Array(4).fill('15.1{h} 12.1 15.2 12.1').join(' ')
  const first = secondTrack ? bar.replace('15.1', '14.1') : bar
  const s = fixture(
    String.raw`\title "Review study" \tempo 180 . ` +
      (secondTrack ? String.raw`\track "Bass" :1 0.5 | 2.5 | 0.5 \track "Practice lead" ` : '') +
      ':16 ' +
      first +
      ' | :16 ' +
      bar +
      ' | :1 15.1',
  )
  const file = Buffer.from(gp(s))
  const uploaded = await request.post('/api/import?name=study.gp', { headers, data: file })
  expect(uploaded.ok()).toBeTruthy()
  const { id } = await uploaded.json()
  const song = (await (await request.get('/api/songs')).json()).find((s: { id: string }) => s.id === id)
  const v = song.versions[0]
  const notes = Array.from({ length: 33 }, (_, i) => [79, 76, 74, 76][i % 4])
  if (secondTrack) notes[0] = 78
  const rate = 48000,
    pcm = new Int16Array(rate * 5.5)
  for (const [i, n] of notes.entries()) {
    const hz = 440 * 2 ** ((n - 69) / 12)
    for (let j = 0; j < rate * 0.11; j++) {
      pcm[rate * 0.3 + i * 7200 + j] = Math.round(12500 * Math.sin((j * 2 * Math.PI * hz) / rate))
    }
  }
  const wav = Buffer.concat([Buffer.from(wavHeader(rate, pcm.length)), Buffer.from(pcm.buffer)])
  const reference = withClock
    ? {
        songId: id,
        version: v.name,
        modified: v.time,
        title: song.title,
        track: secondTrack ? 1 : 0,
        range: { from: 1, to: 3 },
        positions: notes.map((_, i) => ({ ms: 300 + i * 150, tick: i * 240, playing: true })),
      }
    : { title: 'Different song', track: 0, positions: [] }
  const meta = { bpm: 60, tuning: [64, 59, 55, 50, 45, 40], reference }
  const take = await (
    await request.post('/api/recordings', {
      headers,
      data: Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n'), wav]),
    })
  ).json()
  const result = await request.post('/api/recordings?id=' + take.id, { headers, data: '' })
  expect((await result.json()).notes).toBe(notes.length)
  return { id, take: take.id as string, wav, file, v }
}
async function open(page: Page, take: string) {
  await page.goto('/')
  await button(page, '吉他输入').click()
  await button(page, '录音库').click()
  await page.getByLabel('选择录音').selectOption(take)
  await button(page, '演奏复盘').click()
  await expect(button(page, '分析并保存')).toBeEnabled()
}

test('analyse a real WAV against a different GP, inspect timing and replay a selected passage across reloads', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const { id, take, wav, file, v } = await sample(request)
  await open(page, take)
  const ref = page.getByRole('combobox', { name: '参考乐谱', exact: true })
  await expect(ref).toHaveValue('')
  await ref.selectOption(id)
  await expect(page.getByRole('combobox', { name: '对照音轨', exact: true })).toHaveValue('0')
  await page.getByLabel('复盘起始小节').fill('1')
  await page.getByLabel('复盘结束小节').fill('3')
  await button(page, '分析并保存').click()
  const download = page.getByRole('link', { name: '报告 JSON' })
  await expect(download).toBeVisible()
  const original = (await download.getAttribute('href'))!
  const saved: SavedReview = await (await request.get(original)).json()
  expect(saved.comparison).toMatchObject({
    from: 1,
    to: 3,
    bpm: 100,
    hits: 33,
    mode: 'free',
    reliable: true,
  })
  expect(saved.comparison?.figures[0]).toMatchObject({ count: 8, bpm: 100 })
  await expect(page.locator('.rv-figure')).toContainText('勾弦')
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(33)
  expect(await page.locator('.take-modal').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  expect(await page.locator('.rv-player').evaluate((el) => el.clientHeight)).toBeLessThan(80)
  await page.getByLabel('录音回放速度').selectOption('0.5')
  await button(page, '谱上回听').click()
  await expect(page.locator('.rv-sheet .rv-head.rv-hit')).toHaveCount(33)
  const mark = page.locator('.rv-head[aria-label*="第 2 小节"]').first()
  const aligned = () =>
    mark.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return [...document.querySelectorAll('.rv-sheet svg text')].some((note) => {
        const b = note.getBoundingClientRect()
        return (
          note.textContent === '15' &&
          Math.abs(b.x + b.width / 2 - box.x - box.width / 2) < 3 &&
          Math.abs(b.y + b.height / 2 - box.y - box.height / 2) < 6
        )
      })
    })
  await expect.poll(aligned).toBe(true)
  await page.setViewportSize({ width: 980, height: 770 })
  await expect.poll(aligned).toBe(true)
  await mark.click()
  await expect(page.locator('.rv-reading')).toContainText('第 2 小节')
  await expect(page.locator('.rv-head[aria-current]')).toHaveCount(1)
  await expect(button(page, '下一处需复听')).toBeDisabled()
  await button(page, '暂停录音').click()
  await button(page, '统计').click()
  await page.setViewportSize({ width: 1280, height: 720 })
  await button(page, '回听第 2 小节').click()
  await expect(page.locator('.rv-table tbody tr')).toHaveCount(16)
  const audio = page.locator('.take-modal audio')
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(2.4)
  expect(await audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(0.5)
  await button(page, '暂停录音').click()
  await button(page, '逐拍').click()
  await expect(page.locator('.rv-bars button')).toHaveCount(8)
  const box = (await page.locator('.rv-wave canvas').boundingBox())!
  await page.mouse.move(box.x + box.width * 0.48, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.1, box.y + 12)
  await page.mouse.up()
  expect(Number(await page.getByLabel('起始秒').inputValue())).toBeCloseTo(0.55, 1)
  expect(Number(await page.getByLabel('结束秒').inputValue())).toBeCloseTo(2.64, 1)
  await button(page, '循环所选录音').click()
  await expect(button(page, '暂停录音')).toBeVisible()
  await audio.evaluate((el: HTMLAudioElement) => (el.currentTime = 3))
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeLessThan(2)
  await button(page, '暂停录音').click()
  await ref.selectOption('')
  await page.getByLabel('等分假设').selectOption('4')
  await button(page, '分析并保存').click()
  await expect(page.locator('.rv-stats')).toContainText('假设每拍 4 音')
  await expect(page.locator('.rv-stats')).toContainText('100BPM')
  await open(page, take)
  const history = page.getByLabel('历史报告')
  await expect(history.locator('option')).toHaveCount(2)
  await history.selectOption(saved.name)
  await expect(ref).toHaveValue(id)
  await expect(download).toHaveAttribute('href', original)
  await expect(page.locator('.rv-figure')).toContainText('8 组')
  const get = async (url: string) => (await request.get(url)).body()
  expect(await (await request.get(original)).json()).toEqual(saved)
  expect((await get('/api/recordings?id=' + take + '&file=guitar.wav')).equals(wav)).toBeTruthy()
  expect((await get('/api/file?id=' + id + '&file=' + v.name)).equals(file)).toBeTruthy()
  expect(errors).toEqual([])
})

test('recording reference pins the exact version and clock, rejects stale scores and unsafe paths', async ({
  page,
  request,
}) => {
  const { id, take, v } = await sample(request, true)
  await open(page, take)
  await expect(page.getByRole('combobox', { name: '参考乐谱', exact: true })).toHaveValue(id)
  await expect(page.getByLabel('复盘结束小节')).toHaveValue('3')
  await expect(page.getByLabel('对齐依据')).toHaveValue('auto')
  await button(page, '分析并保存').click()
  await expect(page.locator('.rv-context')).toContainText('跟谱时钟')
  await page.getByLabel('对齐依据').selectOption('free')
  await button(page, '分析并保存').click()
  await expect(page.locator('.rv-context')).toContainText('自由演奏')
  await page.getByLabel('历史报告').selectOption({ index: 1 })
  await expect(page.locator('.rv-context')).toContainText('跟谱时钟')
  await expect(button(page, '分析并保存')).toBeEnabled()
  const base = '/api/review?take=' + take
  const invalid = base + '&id=' + id + '&file=' + v.name + '&v=12'
  expect((await request.post(invalid, { data: {}, headers })).status()).toBe(400)
  expect((await request.get('/api/file?id=' + id + '&file=' + v.name + '&v=12')).status()).toBe(400)
  expect((await request.post(base, { data: {} })).status()).toBe(400)
  expect((await request.get(base + '&name=../notes.json')).status()).toBe(400)
  expect((await request.get('/api/review?take=..&wave=1')).status()).toBe(400)
  expect((await request.post(base, { headers, data: { startMs: 900, endMs: 1 } })).status()).toBe(400)
  expect(await (await request.get(base)).json()).toHaveLength(2)
})

test('reopen the exact take reference, loop a figure or bar and play at a precise BPM', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const { id, take } = await sample(request, true, true)
  const other = fixture(String.raw`\title "Another piece" \tempo 120 . :1 0.1`)
  await request.post('/api/import?name=other.gp', { headers, data: Buffer.from(gp(other)) })
  await open(page, take)
  await expect(page.locator('h1')).toHaveText('Another piece')
  await button(page, '分析并保存').click()
  await button(page, '循环练习音型第 1–2 小节').click({ timeout: 8000 })
  await expect(page.getByRole('dialog', { name: '录音库' })).not.toBeVisible()
  await expect(page.locator('h1')).toHaveText('Review study')
  await expect(page.locator('section.selected')).toContainText('Practice lead')
  expect(await page.evaluate(() => localStorage.song)).toBe(id)
  await expect(button(page, '小节 1–2')).toContainText('7 拍')
  await expect
    .poll(async () => Math.abs(+(await page.getByLabel('进度', { exact: true }).inputValue()) - 960))
    .toBeLessThan(3)
  await expect(button(page, '循环')).toHaveClass(/active/)
  await expect(button(page, '播放')).toBeEnabled()
  await expect(page.locator('.meta')).toContainText('100 BPM')
  await button(page, '55.6%').click()
  const bpm = page.getByLabel('练习 BPM')
  await bpm.fill('90')
  await button(page, '提高 1 BPM').click()
  await expect(bpm).toHaveValue('91')
  await expect(page.locator('.meta')).toContainText('91 BPM')
  await button(page, '降低 1 BPM').click()
  await expect(bpm).toHaveValue('90')
  await bpm.fill('20')
  await expect(page.getByRole('alert')).toContainText('45 至 360')
  await bpm.press('Enter')
  await expect(bpm).toHaveValue('90')
  await button(page, '关闭').click()
  await expect(button(page, '50%')).toBeVisible()
  await button(page, '录音库').click()
  await button(page, '演奏复盘').click()
  await button(page, '回听第 2 小节').click()
  await button(page, '循环练习第 2 小节').click()
  await expect(button(page, '小节 2–2')).toBeVisible()
  await expect(page.locator('.meta')).toContainText('100 BPM')
  const progress = page.getByLabel('进度', { exact: true })
  await expect.poll(async () => +(await progress.inputValue())).toBeGreaterThanOrEqual(3839)
  await button(page, '播放').click()
  await expect.poll(async () => +(await progress.inputValue())).toBeGreaterThan(4300)
  const rate = await progress.evaluate(async (el: HTMLInputElement) => {
    const start = +el.value,
      t = performance.now()
    await new Promise((r) => setTimeout(r, 1100))
    return ((+el.value - start) * 60000) / (960 * (performance.now() - t))
  })
  expect(rate).toBeGreaterThan(88)
  expect(rate).toBeLessThan(112)
  await button(page, '停止').click()
  expect(errors).toEqual([])
})

test('a local link pins the saved report and WAV position, opens paused and never requests an input', async ({
  page,
  request,
}) => {
  const { take } = await sample(request, true)
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      ;(window as any).usedInput = true
      throw Error('unexpected microphone')
    }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          ;(window as any).copied = text
        },
      },
    })
  })
  await open(page, take)
  await button(page, '分析并保存').click()
  await button(page, '谱上回听').click()
  const audio = page.locator('.take-modal audio')
  await audio.evaluate((el: HTMLAudioElement) => (el.currentTime = 2.77))
  await expect(page.locator('.rv-reading')).toContainText('第 2 小节')
  await button(page, '复制本机复盘链接').click()
  const copied = await page.evaluate(() => (window as any).copied as string)
  const name = await page.getByLabel('历史报告').inputValue()
  expect(new URL(copied).hash).toBe('#review/' + take + '/' + name + '/score/2770')
  await button(page, '统计').click()
  await button(page, '分析并保存').click()
  await expect(page.getByLabel('历史报告').locator('option')).toHaveCount(2)
  await button(page, '关闭录音库').click()
  await page.goto(copied)
  await expect(page.locator('.rv-reading')).toContainText('第 2 小节')
  await page.reload()
  await expect(page.getByLabel('历史报告')).toHaveValue(name)
  await expect(page.locator('.rv-reading')).toContainText('第 2 小节')
  expect(await audio.evaluate((el: HTMLAudioElement) => [el.currentTime, el.paused])).toEqual([2.77, true])
  expect(await page.evaluate(() => !!(window as any).usedInput)).toBe(false)
  await button(page, '关闭录音库').click()
  await expect.poll(() => new URL(page.url()).hash).toBe('')
  const missing = '1700000000000-00000000-0000-0000-0000-000000000000.json'
  await page.goto(copied.replace(name, missing))
  await expect(page.getByRole('alert')).toContainText('此链接指向的报告已移除')
  await expect(page.locator('.rv-stats')).toHaveCount(0)
  await page.getByLabel('历史报告').selectOption(name)
  await expect(page.locator('.rv-stats')).toContainText('100BPM')
})
