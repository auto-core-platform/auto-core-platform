import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  measureStartupBundle,
  resolveStartupBaseline,
  startupBaselineViolations,
  isPublishMode,
} from '../scripts/check-startup-bundle'

test.describe('AUT-1025 Scenario 3: startup JS bundle budget', { tag: ['@smoke'] }, () => {
  test('production startup bundle does not grow beyond the main baseline', () => {
    const distPwaDir = path.resolve(import.meta.dirname, '../dist-pwa')
    const manifestPath = path.join(distPwaDir, '.vite/manifest.json')
    expect(fs.existsSync(manifestPath), `Expected ${manifestPath} to exist (run npm run build:pwa)`).toBe(true)

    // On main the bundle defines the baseline (published as an artifact); only PRs are checked for growth.
    if (isPublishMode()) {
      return
    }
    const metrics = measureStartupBundle(distPwaDir)
    const baseline = resolveStartupBaseline()
    expect(startupBaselineViolations(metrics, baseline)).toEqual([])
  })
})
