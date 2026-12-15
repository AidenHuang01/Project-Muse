import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture } from './fixture'
import { gp, compare, load } from '../src/score'
import { revision } from '../src/revision'
test('CLI never overwrites a source or accepts musical changes in safe mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'muse-'))
  const input = join(dir, 'original.gp'),
    out = join(dir, 'take.gp'),
    ops = join(dir, 'ops.json')
  const data = Buffer.from(gp(fixture()))
  writeFileSync(input, data)
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' })
  assert.equal(run('export', input, '--out', input).status, 1)
  writeFileSync(
    ops,
    JSON.stringify([{ op: 'delete', track: 0, staff: 0, bar: 1, voice: 0, beat: 0, note: 0 }]),
  )
  const invalid = run('edit', input, ops, '--out', out)
  assert.equal(invalid.status, 2, invalid.stderr)
  assert.equal(JSON.parse(invalid.stdout).accepted, false)
  assert(!existsSync(out))
  const valid = run('optimize', input, '--out', out)
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(JSON.parse(valid.stdout).accepted, true)
  assert.deepEqual(readFileSync(input), data)
  assert(compare(load(data), load(readFileSync(out))).valid)
  const invalidScope = run('validate', input, out, '--track', '0', '--bars', '3')
  assert.equal(invalidScope.status, 2)
  assert.match(invalidScope.stdout, /指定范围以外/)
  assert.equal(run('optimize', input, '--adapt', '--out', join(dir, 'unsafe.gp')).status, 1)
})
test('restore a bar crossing a tie boundary and keep changes elsewhere', () => {
  const orig = gp(fixture(String.raw`\title "Tie" . :4 0.1 10.2 1.1 10.2 | -.2 12.2 0.1 10.2`))
  const base = { track: 0, staff: 0, voice: 0, beat: 1, note: 0 }
  let changed = orig
  for (const bar of [1, 2])
    changed = revision(changed, orig, {
      action: 'edit',
      edit: { ...base, bar, op: 'move', string: 5, fret: 8 },
    }).bytes
  const result = revision(changed, orig, { action: 'restore', range: { track: 0, from: 1, to: 1 } })
  const diff = compare(load(orig), load(result.bytes))
  assert.deepEqual(
    diff.changes.map((c) => c.bar),
    [2],
  )
})
