import { test, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { fixture } from './fixture'
import { gp } from '../src/score'
test('GP import, engraving, playback and rehearsal', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(r.url(), r.status())
  })
  await page.addInitScript(() => {
    const orig = AudioNode.prototype.connect
    const w = window as any
    AudioNode.prototype.connect = function (this: AudioNode, ...args: any[]) {
      if (args[0] instanceof AudioDestinationNode) {
        const meter = this.context.createAnalyser()
        orig.call(this, meter as any)
        w.meter = meter
      }
      return orig.apply(this, args as any)
    } as any
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const real = !process.env.FIXTURE_ONLY && existsSync('.local/song.gp')
  await page
    .locator('input[type=file]')
    .setInputFiles(
      real
        ? '.local/song.gp'
        : { name: 'fixture.gp', mimeType: 'application/octet-stream', buffer: Buffer.from(gp(fixture())) },
    )
  await expect(page.locator('.at-surface svg').first()).toBeVisible({ timeout: 15000 })
  if (real) {
    await expect(page.locator('section')).toHaveCount(5)
    await button('Rhythm Guitar').click()
    await expect(
      page
        .locator('.sheet svg text')
        .filter({ hasText: /^B♭maj7$/ })
        .first(),
    ).toBeVisible()
    await button('Rhythm Guitar Solo').click()
    await button('Lead Guitar Mute').click()
  }
  await button('六线谱').click()
  await button('放大').click()
  await button('播放').click()
  await expect(page.locator('.at-highlight').first()).toBeAttached()
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const meter = (window as any).meter
          if (!meter) return 0
          const wave = new Float32Array(meter.fftSize)
          meter.getFloatTimeDomainData(wave)
          return Math.max(...wave)
        }),
      { timeout: 9000 },
    )
    .toBeGreaterThan(0.00001)
  await button('暂停').click()
  await button('100%').click()
  await button('200%').click()
  await button('关闭').click()
  await button('节拍器').click()
  await page.locator('nav button').filter({ hasText: '小节' }).click()
  await page.getByLabel('结束小节').fill('1')
  await button('循环练习').click()
  await button('播放').click()
  await page.waitForTimeout(2450)
  await expect(button('暂停')).toBeVisible()
  expect(Number(await page.getByLabel('进度').inputValue())).toBeLessThan(3840)
  await button('停止').click()
  await button('循环').click()
  if (real) await button('Lead Guitar').click()
  await button('指法优化').click()
  await button('全曲').click()
  if (real) await page.getByLabel('同时优化所有识别出的电吉他轨').check()
  await button('优化并保存').click()
  await expect(page.getByText('综合成本')).toHaveCount(real ? 2 : 1, { timeout: 25000 })
  await expect(page.getByText('估算难度', { exact: false })).toHaveCount(real ? 2 : 1)
  if (real) {
    const groups = page.locator('summary').filter({ hasText: '连续扫弦与重复 riff' })
    await expect(groups).toHaveCount(2)
    await groups.first().click()
    await expect(
      page.locator('.hand-row').filter({ hasText: '第 100 小节' }).filter({ hasText: '第 102 小节' }),
    ).toHaveCount(1)
    await groups.first().click()
    // Every strum of the original rhythm part is already coherent.
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: /音轨 1 .*修改 0 音/ }),
    ).toBeVisible()
  }
  await button('关闭').click()
  await expect(page.locator('.scroll svg').first()).toBeVisible({ timeout: 10000 })
  await page.locator('.compare button').filter({ hasText: '改动' }).click()
  await page.locator('[role=dialog] .item').first().click()
  await expect(page.locator('.sheet [fill="#ffb563" i]').first()).toBeAttached()
  if (real) expect(await page.locator('.scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await button('并排').click()
  await expect(page.locator('.scroll')).toHaveCount(2)
  await expect(page.locator('.scroll').first().locator('svg').first()).toBeVisible()
  await button('原谱').click()
  await button('播放').click()
  await button('暂停').click()
  await button('当前').click()
  await button('播放').click()
  await button('暂停').click()
  await button('撤销').click()
  await expect(button('重做')).toBeEnabled()
  await button('重做').click()
  await expect(button('并排')).toBeVisible()
  await button('恢复小节').click()
  await button('全曲').click()
  await button('恢复并保存').click()
  await expect(page.getByRole('dialog')).not.toBeVisible({ timeout: 20000 })
  await expect(page.locator('.compare')).toContainText('改动 0', { timeout: 16000 })
  await page.locator('input[type=file]').setInputFiles({
    name: 'manual.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(fixture())),
  })
  await expect(page.locator('h1')).toHaveText('练习')
  await expect(button('播放')).toBeEnabled()
  await button('六线谱').click()
  await button('编辑').click()
  await page.locator('.sheet svg text').filter({ hasText: /^10$/ }).first().click()
  await expect(page.getByRole('dialog')).toContainText('编辑音符')
  await page.getByLabel('品位', { exact: true }).fill('8')
  await button('修改弦品').click()
  await expect(page.locator('.compare').last()).toContainText('改动 1', { timeout: 15000 })
  const download = page.waitForEvent('download')
  await button('导出 GP7').click()
  expect((await download).suggestedFilename()).toContain('GP7.gp')
  expect(errors).toEqual([])
})

test('tab-only view draws eighth-note beams below the frets after switching views', async ({ page }) => {
  const score = fixture(String.raw`\title "Rhythm" . :8 3.1 5.1 3.1 5.1 3.1 5.1 3.1 5.1`)
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'rhythm.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Rhythm')
  const frets = page.locator('.sheet svg g text').filter({ hasText: /^[35]$/ })
  const hasTabBeam = () =>
    frets.evaluateAll((numbers) => {
      if (numbers.length !== 8) return null
      const bottom = Math.max(...numbers.map((n) => n.getBoundingClientRect().bottom))
      const paths = numbers[0].closest('svg')!.querySelectorAll('path')
      return Array.from(paths).some((path) => {
        const rect = path.getBoundingClientRect()
        return rect.top > bottom && rect.width > rect.height * 2 && rect.height > 1
      })
    })
  for (const view of ['双谱', '六线谱', '双谱', '六线谱']) {
    await page.getByRole('button', { name: view, exact: true }).click()
    await expect.poll(hasTabBeam).toBe(view === '六线谱')
  }
})

test('one-click comparison shows the input fingering and preserves the loop and transport', async ({
  page,
}) => {
  const score = fixture(String.raw`\title "Compare" . :8 0.3 2.3 0.2 3.2 0.1 8.2 10.2 12.2 | :2 -.2 15.2`)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'compare.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Compare')
  await button('六线谱').click()
  await button('指法优化').click()
  await button('优化并保存').click()
  await expect(page.getByText('综合成本')).toBeVisible()
  await page.getByText('左手指法与修改理由', { exact: false }).click()
  await expect(page.locator('.hand-row')).toHaveCount(6)
  await expect(page.locator('.hand-row').first()).toContainText('中指')
  await page.getByLabel('只看改动').uncheck()
  await expect(page.locator('.hand-row')).toHaveCount(8)
  await button('关闭').click()
  const frets = page.locator('.sheet svg g text').filter({ hasText: /^\d+$/ })
  const run = async () => (await frets.allTextContents()).slice(0, 8)
  const after = ['10', '12', '9', '12', '9', '12', '10', '12']
  const before = ['0', '2', '0', '3', '0', '8', '10', '12']
  await expect.poll(run).toEqual(after)
  await button('循环').click()
  const toggle = button('一键对比')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(run).toEqual(before)
  await expect(button('编辑')).toBeDisabled()
  await toggle.click()
  await expect.poll(run).toEqual(after)
  await expect(button('编辑')).toBeEnabled()
  await button('播放').click()
  const tick = async () => Number(await page.getByLabel('进度').inputValue())
  await expect.poll(tick).toBeGreaterThan(100)
  const position = await tick()
  await page.keyboard.press('q')
  await expect.poll(run).toEqual(before)
  await expect(button('暂停')).toBeVisible()
  await expect.poll(tick).toBeGreaterThan(position)
  await expect(button('循环')).toHaveClass('active')
  await page.keyboard.press('q')
  await expect.poll(run).toEqual(after)
})

test('successive optimizations highlight only the notes changed in the selected comparison', async ({
  page,
}) => {
  const phrase = ':8 0.3 2.3 0.2 3.2 0.1 8.2 10.2 12.2 | :2 -.2 15.2'
  const score = fixture(String.raw`\title "Two passes" . ${phrase} | ${phrase}`)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'two-passes.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Two passes')
  await button('六线谱').click()
  for (const bar of ['1', '3']) {
    await button('指法优化').click()
    await page.getByLabel('起始小节').fill(bar)
    await page.getByLabel('结束小节').fill(bar)
    await button('优化并保存').click()
    await expect(page.getByText('综合成本')).toBeVisible()
    await button('关闭').click()
  }
  const yellow = (side = 'last') => {
    const sheets = page.locator('.sheet')
    return (side === 'last' ? sheets.last() : sheets.first())
      .locator('g text[fill="#ffb563" i]')
      .filter({ hasText: /^\d+$/ })
  }
  const old = ['0', '2', '0', '3', '0', '8']
  const updated = ['10', '12', '9', '12', '9', '12']
  await expect(yellow()).toHaveText(updated)
  await button('一键对比').click()
  await expect(yellow()).toHaveText(old)
  await page.locator('.compare button').filter({ hasText: '改动' }).click()
  await expect(page.locator('[role=dialog] .item')).toHaveCount(6)
  await expect(page.locator('[role=dialog] .item').filter({ hasText: '第 3 小节' })).toHaveCount(6)
  await button('关闭').click()
  await button('一键对比').click()
  await expect(yellow()).toHaveText(updated)
  await button('并排').click()
  await expect(yellow('first')).toHaveText([...old, ...old])
  await expect(yellow()).toHaveText([...updated, ...updated])
  await button('当前').click()
  await expect(yellow()).toHaveText(updated)
})
test('inline chord diagrams appear once per grip and toggle across notation views', async ({ page }) => {
  const c = '(0.1 1.2 0.3 2.4 3.5)',
    f = '(1.1 1.2 2.3 3.4 3.5 1.6)'
  const score = fixture(String.raw`\title "Strum" . :4 ${c} ${c} ${c} ${c} | ${c} ${c} ${f} ${f}`)
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'strum.gp',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(gp(score)),
  })
  await expect(page.locator('h1')).toHaveText('Strum')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const labels = page.locator('.sheet svg text').filter({ hasText: /^[CF]$/ })
  // alphaTab's SMuFL guitar fretboard dot is U+E858.
  const dots = page.locator('.sheet svg text').filter({ hasText: '\ue858' })
  for (const view of ['双谱', '六线谱', '五线谱']) {
    await button(view).click()
    await expect(labels).toHaveText(['C', 'F'])
    await expect(dots).toHaveCount(9)
  }
  await button('和弦图').click()
  await expect(labels).toHaveCount(0)
  await expect(dots).toHaveCount(0)
  await button('和弦图').click()
  await expect(labels).toHaveText(['C', 'F'])
  await expect(dots).toHaveCount(9)
})
test('re-optimizing a split strum replaces both diagrams with a single consistent shape', async ({
  page,
}) => {
  const low = '(1.1 3.2 3.3 3.4 1.5)',
    high = '(6.2 7.3 8.4 8.5 6.6)'
  const score = fixture(String.raw`\title "Unify" . :8 ${high} ${high} ${Array(6).fill(low).join(' ')}`)
  await page.goto('/')
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'unify.gp',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(gp(score)),
    })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const names = page.locator('.sheet svg text').filter({ hasText: /^B♭$/ })
  await expect(page.locator('h1')).toHaveText('Unify')
  await expect(names).toHaveCount(2)
  await button('指法优化').click()
  await button('优化并保存').click()
  await expect(page.getByText('综合成本')).toBeVisible()
  await button('关闭').click()
  await expect(names).toHaveCount(1)
  await button('一键对比').click()
  await expect(names).toHaveCount(2)
  await button('一键对比').click()
  await expect(names).toHaveCount(1)
})

test('a late import cannot switch the score after a second selection', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let release!: () => void
  const delayed = new Promise<void>((resolve) => { release = resolve })
  const started = page.waitForRequest('**/api/import?name=slow.gp')
  await page.route('**/api/import?name=slow.gp', async (route) => {
    await delayed
    await route.continue()
  })
  await page.goto('/')
  const upload = (title: string) =>
    page.locator('input[type=file]').setInputFiles({
      name: title + '.gp',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(gp(fixture('\\title "' + title + '" . :1 0.5'))),
    })
  await upload('slow')
  await started
  await upload('recent')
  await expect(page.locator('h1')).toHaveText('recent')
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeEnabled()
  const id = await page.evaluate(() => localStorage.song)
  const slow = page.waitForResponse('**/api/import?name=slow.gp')
  release()
  await slow
  await page.getByRole('button', { name: '乐谱库', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('slow', { exact: false }).first()).toBeVisible()
  await expect(page.locator('h1')).toHaveText('recent')
  expect(await page.evaluate(() => localStorage.song)).toBe(id)
  expect(errors).toEqual([])
})
