// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/** AUT-4788: own money rounding in the web may only get fewer (a unit test of the API runs the same check). */
const REPO = join(__dirname, '..', '..', '..')

function check(...args: string[]) {
  const result = spawnSync(process.execPath, [join(REPO, 'tools', 'check-money-rounding.mjs'), ...args], {
    cwd: REPO,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

// Each case starts the check as its own process and parses the sources; a loaded CI runner needs more than 5 s.
describe('money rounding guard', { timeout: 60_000 }, () => {
  it('the web has no own rounding beyond the baseline', () => {
    const result = check('--side', 'web')

    expect(result.output).toContain('money rounding check passed')
    expect(result.status).toBe(0)
  })

  describe('on a scratch repository', () => {
    let root: string
    let baseline: string

    const write = (file: string, source: string) => {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), source)
    }
    const run = (...args: string[]) => check('--root', root, '--baseline', baseline, ...args)

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'money-rounding-'))
      baseline = join(root, 'baseline.json')
      writeFileSync(baseline, '{ "files": {} }')
    })
    afterEach(() => rmSync(root, { recursive: true, force: true }))

    it.each([
      ['Math.round(… * 100)', 'export const a = (x: number) => Math.round((x + 1) * 100) / 100'],
      ['toFixed(2) used for calculating', 'export const a = (x: number) => Number(x.toFixed(2))'],
      ['toFixed(2) used for calculating', 'export const a = (x: number) => (x * 1.2).toFixed(2)'],
      ['own roundMoney / roundCents / toCents', 'export function roundMoney(x: number) { return x }'],
      ['own roundMoney / roundCents / toCents', 'export const toCents = (x: string) => Number(x)'],
    ])('fails on a new %s in web and API: %s', (label, source) => {
      write('apps/core-web/src/a.ts', source)
      write('apps/core-api/src/b.ts', source)

      const result = run()

      expect(result.status).toBe(1)
      expect(result.output).toContain(`apps/core-web/src/a.ts: 1 x ${label}`)
      expect(result.output).toContain(`apps/core-api/src/b.ts: 1 x ${label}`)
    })

    it('accepts formatting, comments, strings, tests and the shared module', () => {
      write(
        'apps/core-web/src/a.ts',
        [
          '// Math.round(x * 100)',
          "export const text = 'toFixed(2) Math.round(x * 100)'",
          'export const shown = (cents: number, x: number) => [(cents / 100).toFixed(2), x.toFixed(2)]',
          'export const percent = (x: number) => Math.round(x * 1000)',
        ].join('\n'),
      )
      write('apps/core-web/src/a.test.ts', 'export const a = Math.round(1 * 100)')
      write('apps/core-web/src/lib/money.ts', 'export function roundCents(x: number) { return x }')

      expect(run().status).toBe(0)
    })

    it('fails until a shrunk count is written back, and never raises a count', () => {
      write('apps/core-web/src/a.ts', 'export const a = Math.round(1 * 100)')
      writeFileSync(baseline, '{ "files": { "apps/core-web/src/a.ts": { "mathRound": 2 } } }')

      expect(run().output).toContain('the baseline still lists 2')
      expect(run('--update-baseline').status).toBe(0)
      expect(run().status).toBe(0)

      write('apps/core-web/src/a.ts', 'export const a = [Math.round(1 * 100), Math.round(2 * 100)]')
      expect(run('--update-baseline').status).toBe(1)
      expect(readFileSync(baseline, 'utf8')).toContain('"mathRound": 1')
    })

    it('fails when the baseline file is missing', () => {
      rmSync(baseline)

      expect(run().status).toBe(2)
    })
  })
})
