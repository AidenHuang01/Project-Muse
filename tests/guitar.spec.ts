import { test, expect } from '@playwright/test'
import { fixture } from './fixture'
import { gp } from '../src/score'

test('guitar panel grants access, releases probe, analyses actual Web Audio samples and follows score', async ({
  page,
}) => {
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
      osc.connect(gain).connect(destination)
      osc.start()
      w.captures.push(destination.stream.getAudioTracks()[0])
      return destination.stream
    }
  })
  await page.goto('/')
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
