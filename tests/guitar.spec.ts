import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture'
import { gp } from '../src/score'

async function guitarSimulator(page: Page) {
  await page.addInitScript(() => {
    const w = window as any
    w.requests = []
    w.captures = []
    const available = [
      { deviceId: 'other', kind: 'audioinput', label: 'Microphone' },
      { deviceId: 'thr', kind: 'audioinput', label: 'Digital Audio Interface (Yamaha THR10II)' },
    ]
    navigator.mediaDevices.enumerateDevices = async () =>
      (w.requests.length ? available : []) as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia = async (params) => {
      const options = params!.audio as MediaTrackConstraints
      w.requests.push(options)
      const ctx = new AudioContext()
      const destination = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      osc.frequency.value = 110
      const gain = ctx.createGain()
      gain.gain.value = 0.2
      w.playNote = (hz: number) => {
        gain.gain.value = hz ? 0.2 : 0
        osc.frequency.value = hz || 110
      }
      osc.connect(gain).connect(destination)
      osc.start()
      w.captures.push(destination.stream.getAudioTracks()[0])
      return destination.stream
    }
  })
  await page.goto('/')
}

test('guitar panel grants access, releases probe, analyses actual Web Audio samples and follows score', async ({
  page,
}) => {
  await guitarSimulator(page)
  const s = fixture(String.raw`\title "Tuner" . :1 0.5 | (0.5 2.4 2.3) | 2.5`)
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'tuner.gp', mimeType: 'application/octet-stream', buffer: Buffer.from(gp(s)) })
  await expect(page.locator('h1')).toHaveText('Tuner')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('吉他输入').click()
  expect(await page.evaluate(() => (window as any).requests)).toHaveLength(0)
  await button('授权并连接').click()
  const panel = page.getByRole('region', { name: '吉他输入面板' })
  await expect(panel).toContainText('110.0 Hz')
  await expect(panel).toContainText('谱面 A2')
  await expect(panel).toContainText('音准吻合')
  const states = () =>
    page.evaluate(() => (window as any).captures.map((t: MediaStreamTrack) => t.readyState))
  expect(await states()).toEqual(['ended', 'live'])
  expect(await page.evaluate(() => (window as any).requests[1])).toMatchObject({
    deviceId: { exact: 'thr' },
    echoCancellation: false,
    autoGainControl: false,
    noiseSuppression: false,
  })
  await button('播放').click()
  await expect(panel).toContainText('和弦 · 仅测音')
  await expect(panel).toContainText('低 2 个半音')
  await button('暂停').click()
  await button('断开').click()
  expect(await states()).toEqual(['ended', 'ended'])
  await button('连接').click()
  await expect(panel).toContainText('110.0 Hz')
  await button('关闭吉他输入').click()
  await expect.poll(states).toEqual(['ended', 'ended', 'ended'])
})

test('other microphones require explicit selection when THR is missing', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any
    w.requests = 0
    navigator.mediaDevices.enumerateDevices = async () =>
      [{ deviceId: 'desk', kind: 'audioinput', label: 'Desk Mic' }] as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia = async () => {
      w.requests++
      throw new Error('Unexpected capture')
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: '吉他输入', exact: true }).click()
  await page.getByRole('button', { name: '授权并连接' }).click()
  await expect(page.getByRole('status')).toContainText('没有识别到 THR')
  await expect(page.getByLabel('吉他输入设备')).toHaveValue('')
  expect(await page.evaluate(() => (window as any).requests)).toBe(0)
})

test('refused browser permission is actionable and no capture is left running', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => []
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('denied', 'NotAllowedError')
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: '吉他输入', exact: true }).click()
  await page.getByRole('button', { name: '授权并连接' }).click()
  await expect(page.getByRole('status')).toContainText('允许麦克风访问')
  await expect(page.getByRole('meter')).toHaveCount(0)
})
test('wait mode holds the cursor, requires new attacks, jumps over chords, loops and exits', async ({
  page,
}) => {
  await guitarSimulator(page)
  const score = fixture(String.raw`\title "Wait" . :4 r 0.5 0.5 (0.5 2.4) | :2 2.5 3.5`)
  await page.locator('input[type=file]').setInputFiles({
    name: 'wait.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Wait')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const play = (hz: number) => page.evaluate((value) => (window as any).playNote(value), hz)
  const row = page.getByRole('region', { name: '等待演奏练习' })
  const atTick = (tick: number) =>
    expect
      .poll(async () => Math.abs(Number(await page.getByLabel('进度').inputValue()) - tick))
      .toBeLessThanOrEqual(1)
  await click('吉他输入')
  await click('授权并连接')
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  await click('等待演奏')
  await expect(row).toContainText('请弹 A2')
  await expect(row).toContainText('5 弦 0 品')
  await atTick(960)
  const cursor = page.locator('.at-cursor-beat').first()
  await expect(cursor).toBeVisible()
  const x = (await cursor.boundingBox())!.x
  await play(123.47)
  await expect(row).toContainText('高 2 个半音')
  await page.waitForTimeout(200)
  await atTick(960)
  await play(110)
  await expect(row).toContainText('第 2 / 4 音')
  await atTick(1920)
  await expect.poll(async () => (await cursor.boundingBox())!.x).toBeGreaterThan(x)
  await page.waitForTimeout(500)
  await expect(row).toContainText('止音后再拨一次')
  await play(0)
  await expect(row).toContainText('等待拨弦')
  await play(110)
  await expect(row).toContainText('请弹 B2')
  await expect(row).toContainText('上一音正确')
  await atTick(3840)
  await play(123.47)
  await expect(row).toContainText('请弹 C3')
  await play(130.81)
  await expect(row).toContainText('练习完成 · 4 个单音')
  await click('重新练习')
  await atTick(960)
  await page.locator('nav button').filter({ hasText: '小节' }).click()
  await page.getByLabel('起始小节').fill('2')
  await page.getByLabel('结束小节').fill('2')
  await click('循环练习')
  await click('等待演奏')
  await expect(row).toContainText('第 1 / 2 音')
  await play(123.47)
  await expect(row).toContainText('请弹 C3')
  await play(130.81)
  await expect(row).toContainText('第 2 轮')
  await atTick(3840)
  await click('播放')
  await expect(row).toHaveCount(0)
  await click('等待演奏')
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible()
  await expect(row).toBeVisible()
  await click('停止')
  await expect(row).toHaveCount(0)
  await click('等待演奏')
  await click('断开')
  await expect(row).toHaveCount(0)
})

test('normal playback annotates correct, wrong and undetected single notes on the score', async ({
  page,
}) => {
  await guitarSimulator(page)
  const score = fixture(String.raw`\title "Follow" \tempo 85 . :4 0.5 2.5 3.5 (0.5 2.4) | :4 2.5 3.5 0.5 r`)
  await page.locator('input[type=file]').setInputFiles({
    name: 'follow.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Follow')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const play = (hz: number) => page.evaluate((value) => (window as any).playNote(value), hz)
  const row = page.getByRole('region', { name: '跟弹结果' })
  const marks = page.locator('.score-mark')
  const progress = page.getByLabel('进度')
  await click('吉他输入')
  await click('授权并连接')
  await expect(row).toBeVisible()
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  await click('播放')
  await expect(marks.first()).toHaveText('✓')
  await expect.poll(async () => Number(await progress.inputValue())).toBeGreaterThan(990)
  await play(146.83)
  await expect(marks.nth(1)).toHaveText('D3')
  await play(0)
  await expect(marks.nth(2)).toHaveText('–')
  await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible()
  await click('暂停')
  await expect(row).toContainText('弹对 1')
  await expect(row).toContainText('弹错 1')
  await expect(row).toContainText('未检出 1')
  await expect(marks).toHaveCount(3)
  const rings = page.locator('.mark-ring')
  await expect(rings).toHaveCount(6)
  const markX = async () => (await marks.nth(1).boundingBox())!.x
  const before = await markX()
  await click('六线谱')
  await expect(rings).toHaveCount(3)
  await click('双谱')
  await expect(rings).toHaveCount(6)
  await click('六线谱')
  await expect(rings).toHaveCount(3)
  await click('放大')
  await expect.poll(markX).toBeGreaterThan(before)
  await expect(marks.nth(1)).toBeInViewport()
  const wrong = await marks.nth(1).boundingBox()
  const fret = await rings.nth(1).boundingBox()
  expect(Math.abs(wrong!.x + wrong!.width / 2 - fret!.x - fret!.width / 2)).toBeLessThan(1)
  await expect(marks).toHaveCount(3)
  await click('跟弹标记')
  await expect(marks).toHaveCount(0)
  await click('跟弹标记')
  await expect(marks).toHaveCount(3)
  await click('清除标记')
  await expect(marks).toHaveCount(0)
})

test('bend release and connected slide follow the played pitch path in both practice modes', async ({
  page,
}) => {
  await guitarSimulator(page)
  const score = fixture(String.raw`\title "Motion" \tempo 70 . :2 12.3{b (0 4 0)} 10.2{sl} | :1 15.2`)
  await page.locator('input[type=file]').setInputFiles({
    name: 'motion.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const play = (hz: number) => page.evaluate((value) => (window as any).playNote(value), hz)
  await expect(page.locator('h1')).toHaveText('Motion')
  await click('吉他输入')
  await click('授权并连接')
  await expect(page.locator('.input-match')).toContainText('推弦回落 G4 → A4 → G4')
  await click('等待演奏')
  const row = page.locator('.wait-row')
  await play(392)
  await expect(row).toContainText('上行到 A4')
  await play(440)
  await expect(row).toContainText('下降到 G4')
  await play(392)
  await expect(row).toContainText('请弹 连滑 A4 → D5')
  await play(440)
  await expect(row).toContainText('上行到 D5')
  await play(587.33)
  await expect(row).toContainText('练习完成')
  await click('退出等待')
  await click('停止')
  await expect(page.locator('.input-match')).toContainText('推弦回落')
  await play(392)
  await click('播放')
  await expect.poll(async () => Number(await page.getByLabel('进度').inputValue())).toBeGreaterThan(250)
  await play(440)
  await page.waitForTimeout(200)
  await play(392)
  await expect(page.locator('.score-mark.correct')).toHaveCount(1)
  await expect(page.locator('.input-match')).toContainText('连滑 A4 → D5')
  await play(440)
  await page.waitForTimeout(240)
  await play(493.88)
  await page.waitForTimeout(200)
  await play(587.33)
  await expect(page.locator('.score-mark.correct')).toHaveCount(2)
  await expect(page.locator('.mark-ring')).toHaveCount(6)
  await expect(page.locator('.follow-detail')).toContainText('连滑 A4 → D5')
  await click('暂停')
})

test('records selected input, persists WAV and timed notes, reopens the GP draft after reload', async ({
  page,
}) => {
  await guitarSimulator(page)
  const score = fixture(String.raw`\title "Capture" \tempo 120 . :1 0.5 | 2.5`)
  await page.locator('input[type=file]').setInputFiles({
    name: 'capture.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Capture')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const play = (hz: number) => page.evaluate((v) => (window as any).playNote(v), hz)
  await button('吉他输入').click()
  await button('授权并连接').click()
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  await page.getByLabel('转谱速度').fill('105')
  await button('开始录音').click()
  await expect(button('停止录音并转谱')).toBeVisible()
  await expect(button('关闭吉他输入')).toBeDisabled()
  await expect(button('断开')).toBeDisabled()
  await button('播放').click()
  await page.waitForTimeout(350)
  for (const hz of [123.47, 164.81]) {
    await play(0)
    await page.waitForTimeout(120)
    await play(hz)
    await page.waitForTimeout(380)
  }
  await button('停止录音并转谱').click()
  await expect(page.locator('.rec-status')).toContainText('已保存 · 3 个音')
  expect(await page.evaluate(() => (window as any).requests)).toHaveLength(2)
  await page.reload()
  await button('吉他输入').click()
  await button('录音库').click()
  const dialog = page.getByRole('dialog', { name: '录音库' })
  await expect(dialog.locator('tbody tr')).toHaveCount(3)
  await expect(dialog).toContainText('105 BPM')
  const getFile = async (name: string) =>
    page.request.get((await dialog.getByRole('link', { name, exact: true }).getAttribute('href'))!)
  const data = await (await getFile('JSON')).json()
  expect(data.notes.map((n: { midi: number }) => n.midi)).toEqual([45, 47, 52])
  expect(data.reference.title).toBe('Capture')
  expect(data.reference.songId).toMatch(/^[a-f0-9-]{36}$/)
  expect(data.reference.version).toBe('original.gp')
  expect(data.reference.modified).toBeGreaterThan(0)
  expect(data.reference.positions.some((p: { playing: boolean }) => p.playing)).toBe(true)
  expect(data.notes[1].startMs).toBeGreaterThan(350)
  expect(data.notes[1].durationMs).toBeGreaterThan(280)
  const wav = await (await getFile('WAV')).body()
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44)
  expect(wav.length).toBeGreaterThan(data.sampleRate * 2)
  await dialog.locator('tbody button').nth(1).click()
  await expect
    .poll(() => dialog.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0.4)
  await button('演奏复盘').click()
  await expect(dialog.getByLabel('对齐依据')).toHaveValue('auto')
  await button('分析并保存').click()
  await expect(dialog.locator('.rv-context')).toContainText('跟谱时钟')
  await button('音符记录').click()
  await button('导入并打开草谱').click()
  await expect(page.locator('h1')).toContainText('Guitar Take')
  await button('播放').click()
  await expect(button('暂停')).toBeVisible()
})

test('recording silence saves audio without inventing a score', async ({ page }) => {
  await guitarSimulator(page)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('吉他输入')
  await click('授权并连接')
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  await page.evaluate(() => (window as any).playNote(0))
  await page.waitForTimeout(200)
  await click('开始录音')
  await expect(page.getByLabel('停止录音并转谱')).toBeVisible()
  await page.waitForTimeout(400)
  await click('停止录音并转谱')
  await expect(page.locator('.rec-status')).toContainText('没有检测到稳定的单音')
  await click('录音库')
  await expect(page.getByRole('link', { name: 'WAV', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'GP', exact: true })).toHaveCount(0)
})

test('records another take on the same input and saves captured blocks on device loss', async ({
  page,
}) => {
  await guitarSimulator(page)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('吉他输入')
  await click('授权并连接')
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  for (const unplug of [false, true]) {
    await click('开始录音')
    await expect(page.getByLabel('停止录音并转谱')).toBeVisible()
    await page.waitForTimeout(500)
    if (unplug) await page.evaluate(() => (window as any).captures.at(-1).dispatchEvent(new Event('ended')))
    else await click('停止录音并转谱')
    await expect(page.locator('.rec-status')).toContainText('已保存 · 1 个音')
  }
  await click('录音库')
  await expect(page.getByRole('dialog', { name: '录音库' }).locator('tbody tr')).toHaveCount(1)
  const select = page.getByLabel('选择录音')
  expect(await select.locator('option').count()).toBeGreaterThanOrEqual(2)
})

test('recovers a saved WAV after a failed transcription request without recording it twice', async ({
  page,
}) => {
  await guitarSimulator(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('吉他输入').click()
  await button('授权并连接').click()
  await expect(page.locator('.live-pitch')).toContainText('110.0 Hz')
  await page.route('**/api/recordings?id=*', (route) => route.abort(), { times: 1 })
  await button('开始录音').click()
  await expect(button('停止录音并转谱')).toBeVisible()
  await page.waitForTimeout(450)
  await button('停止录音并转谱').click()
  await expect(page.locator('.rec-error').first()).toContainText('WAV 已保存')
  await page.reload()
  await button('吉他输入').click()
  await button('录音库').click()
  const dialog = page.getByRole('dialog', { name: '录音库' })
  await expect(button('重试转谱')).toBeEnabled()
  const id = await page.getByLabel('选择录音').inputValue()
  await expect(button('演奏复盘')).toBeDisabled()
  await button('重试转谱').click()
  await expect(dialog.locator('tbody tr')).toHaveCount(1)
  await expect(page.getByLabel('选择录音')).toHaveValue(id)
  await expect(button('演奏复盘')).toBeEnabled()
  expect(await page.evaluate(() => (window as any).requests)).toHaveLength(0)
})

test('the live playback clock keeps the first note of the following bar out of a loop review', async ({
  page,
}) => {
  await guitarSimulator(page)
  const score = fixture(
    String.raw`\title "Looped" \tempo 150 . :1 2.5 | :8 0.5 2.5 3.5 5.5 7.5 5.5 3.5 2.5 | :1 0.1`,
  )
  await page.locator('input[type=file]').setInputFiles({
    name: 'clock.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(page.locator('h1')).toHaveText('Looped')
  await page.locator('nav button').filter({ hasText: '小节' }).click()
  await page.getByLabel('起始小节', { exact: true }).fill('2')
  await page.getByLabel('结束小节', { exact: true }).fill('2')
  await button('循环练习').click()
  await button('吉他输入').click()
  await button('授权并连接').click()
  await button('开始录音').click()
  await expect(button('停止录音并转谱')).toBeVisible()
  await button('播放').click()
  const pos = async () => +(await page.getByLabel('进度', { exact: true }).inputValue())
  await expect.poll(pos).toBeGreaterThan(6200)
  await expect.poll(pos).toBeLessThan(5400)
  await expect.poll(pos).toBeGreaterThan(5550)
  await button('暂停').click()
  await button('停止录音并转谱').click()
  await expect(page.locator('.rec-status')).toContainText('已保存')
  await button('录音库').click()
  const notes = await (
    await page.request.get(
      (await page.getByRole('link', { name: 'JSON', exact: true }).getAttribute('href'))!,
    )
  ).json()
  expect(notes.reference.positions[0].loop).toEqual({ startTick: 3840, endTick: 7679 })
  await button('演奏复盘').click()
  await button('全部播放记录').click()
  await button('分析并保存').click()
  const saved = await (
    await page.request.get((await page.getByRole('link', { name: '报告 JSON' }).getAttribute('href'))!)
  ).json()
  expect(saved.comparison.passes).toBeGreaterThanOrEqual(2)
  expect(saved.comparison.bars[0]).toMatchObject({ bar: 2, targets: 8 })
  expect(saved.comparison.events.every((e: { bar: number }) => e.bar === 2)).toBe(true)
  expect(saved.comparison.segments[0]).toMatchObject({ complete: true, loopTargets: 8 })
  await expect(page.locator('.rv-segments')).toContainText('完整循环')
  await button('回听第 1 段').click()
  await expect(page.locator('.rv-context')).toContainText('第 1 段')
  await expect(page.locator('.rv-log tbody tr')).toHaveCount(8)
  await button('全部分段').click()
  await expect(page.locator('.rv-log tbody tr')).toHaveCount(saved.comparison.targets)
  await button('谱上回听').click()
  await expect(page.locator('.rv-head')).toHaveCount(8)
  await button('下一处需复听').click()
  await expect(page.locator('.rv-reading')).toContainText('第 2 小节')
  await expect(page.locator('.rv-reading')).toContainText('第 1 段')
})
