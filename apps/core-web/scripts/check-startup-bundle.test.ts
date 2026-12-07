import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  measureStartupBundle,
  ORIGIN_MAIN_STARTUP_BASELINE,
  resolveStartupBaseline,
  startupBaselineViolations,
  isPublishMode,
  STARTUP_BASELINE_FILE_ENV,
  STARTUP_BASELINE_MODE_ENV,
  STARTUP_BUDGET_TOLERANCE_BYTES,
} from './check-startup-bundle'

describe('check-startup-bundle', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('walks entry chunk static imports and CSS assets from Vite manifest.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-bundle-'))
    tempDirs.push(dir)
    fs.mkdirSync(path.join(dir, '.vite'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })

    fs.writeFileSync(path.join(dir, 'assets/index.js'), 'console.log("entry")')
    fs.writeFileSync(path.join(dir, 'assets/vendor.js'), 'export const x = 1')
    fs.writeFileSync(path.join(dir, 'assets/index.css'), 'body{}')
    fs.writeFileSync(path.join(dir, 'assets/lazy.js'), 'export const lazy = 1')

    fs.writeFileSync(
      path.join(dir, '.vite/manifest.json'),
      JSON.stringify({
        'src/main.tsx': {
          file: 'assets/index.js',
          isEntry: true,
          imports: ['_vendor.js'],
          dynamicImports: ['src/LazyPage.tsx'],
          css: ['assets/index.css'],
        },
        '_vendor.js': { file: 'assets/vendor.js' },
        'src/LazyPage.tsx': { file: 'assets/lazy.js', isDynamicEntry: true },
      }),
    )

    const metrics = measureStartupBundle(dir)
    expect(metrics.startupFiles).toBe(4) // index.html + index.js + vendor.js + index.css
    expect(metrics.startupAssetFiles).toBe(3)
    expect(metrics.entryFile).toBe('assets/index.js')
    expect(metrics.startupRawBytes).toBe(
      'console.log("entry")'.length + 'export const x = 1'.length + 'body{}'.length,
    )
  })

  it('verifies built production bundle does not grow beyond the main baseline when dist exists', () => {
    const distDir = path.resolve(import.meta.dirname, '../dist')
    if (!fs.existsSync(path.join(distDir, '.vite/manifest.json'))) {
      return
    }
    // On main the bundle defines the baseline (published as an artifact), so there is nothing to regress against.
    if (isPublishMode()) {
      return
    }
    const metrics = measureStartupBundle(distDir)
    const baseline = resolveStartupBaseline()
    expect(startupBaselineViolations(metrics, baseline)).toEqual([])
  })

  it('falls back to the recorded constant when no baseline file is provided', () => {
    expect(resolveStartupBaseline({})).toEqual(ORIGIN_MAIN_STARTUP_BASELINE)
  })

  it('reads main baseline metrics from the CI-provided JSON file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-baseline-'))
    tempDirs.push(dir)
    const file = path.join(dir, 'startup-metrics.json')
    fs.writeFileSync(
      file,
      JSON.stringify({ startupFiles: 40, startupGzipBytes: 500000, entryGzipBytes: 300000 }),
    )
    expect(resolveStartupBaseline({ [STARTUP_BASELINE_FILE_ENV]: file })).toEqual({
      startupFiles: 40,
      startupGzipBytes: 500000,
      entryGzipBytes: 300000,
    })
  })

  it('detects publish mode from the environment', () => {
    expect(isPublishMode({ [STARTUP_BASELINE_MODE_ENV]: 'publish' })).toBe(true)
    expect(isPublishMode({ [STARTUP_BASELINE_MODE_ENV]: 'check' })).toBe(false)
    expect(isPublishMode({})).toBe(false)
  })

  it('allows matching main and growth within tolerance, rejects real growth', () => {
    const baseline = { startupFiles: 44, startupGzipBytes: 536000, entryGzipBytes: 348000 }
    const same = { ...baseline, startupAssetFiles: 43, startupRawBytes: 1, entryFile: 'x', entryRawBytes: 1 }
    expect(startupBaselineViolations(same, baseline)).toEqual([])
    const withinTolerance = { ...same, startupGzipBytes: 536000 + STARTUP_BUDGET_TOLERANCE_BYTES }
    expect(startupBaselineViolations(withinTolerance, baseline)).toEqual([])
    const grown = { ...same, startupGzipBytes: 536000 + STARTUP_BUDGET_TOLERANCE_BYTES + 1 }
    expect(startupBaselineViolations(grown, baseline)).toHaveLength(1)
    const moreFiles = { ...same, startupFiles: 45 }
    expect(startupBaselineViolations(moreFiles, baseline)).toHaveLength(1)
  })
})
