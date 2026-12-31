import fs from 'node:fs'
import { measureStartupBundle } from './measure-startup-bundle.mjs'
import type { StartupBundleMetrics } from './measure-startup-bundle.mjs'

export { measureStartupBundle }
export type { StartupBundleMetrics }

/**
 * Fallback budget used only for local runs and when no main baseline artifact is available in CI.
 * In CI the guard compares against main's measured startup bundle (published as the
 * `main-startup-baseline-*` artifacts), so this constant no longer gates main or PRs day to day.
 * Recorded on origin/main (967c27f20, startup gzip re-based after main exceeded 536_000 in CI at 536_030).
 */
export const ORIGIN_MAIN_STARTUP_BASELINE = {
  startupFiles: 44,
  startupRawBytes: 1_749_448,
  startupGzipBytes: 536_500,
  entryRawBytes: 1_134_785,
  entryGzipBytes: 348_005,
} as const

/** Absorbs build nondeterminism and routine library updates (Radix 1.10 adds about 4.3 kB); a PR may not grow the startup bundle beyond main by more than this. */
export const STARTUP_BUDGET_TOLERANCE_BYTES = 5120

/** CI sets this to the downloaded main baseline JSON; absent locally, the fallback constant is used. */
export const STARTUP_BASELINE_FILE_ENV = 'STARTUP_BASELINE_FILE'
/** CI sets this to `publish` on main (main defines the baseline, so the assertion is skipped). */
export const STARTUP_BASELINE_MODE_ENV = 'STARTUP_BASELINE_MODE'

export type StartupBaseline = Pick<
  StartupBundleMetrics,
  'startupFiles' | 'startupGzipBytes' | 'entryGzipBytes'
>

export function isPublishMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[STARTUP_BASELINE_MODE_ENV] === 'publish'
}

/** Read main's measured baseline from the CI-provided JSON, falling back to the recorded constant. */
export function resolveStartupBaseline(env: NodeJS.ProcessEnv = process.env): StartupBaseline {
  const file = env[STARTUP_BASELINE_FILE_ENV]
  if (file && fs.existsSync(file)) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as StartupBundleMetrics
    return {
      startupFiles: parsed.startupFiles,
      startupGzipBytes: parsed.startupGzipBytes,
      entryGzipBytes: parsed.entryGzipBytes,
    }
  }
  return ORIGIN_MAIN_STARTUP_BASELINE
}

/** A PR may match main but not grow it: file count must not increase, bytes may grow only within tolerance. */
export function startupBaselineViolations(
  metrics: StartupBundleMetrics,
  baseline: StartupBaseline,
  toleranceBytes: number = STARTUP_BUDGET_TOLERANCE_BYTES,
): string[] {
  const violations: string[] = []
  if (metrics.startupFiles > baseline.startupFiles) {
    violations.push(`startupFiles ${metrics.startupFiles} > main ${baseline.startupFiles}`)
  }
  if (metrics.startupGzipBytes > baseline.startupGzipBytes + toleranceBytes) {
    violations.push(
      `startupGzipBytes ${metrics.startupGzipBytes} > main ${baseline.startupGzipBytes} + ${toleranceBytes}`,
    )
  }
  if (metrics.entryGzipBytes > baseline.entryGzipBytes + toleranceBytes) {
    violations.push(
      `entryGzipBytes ${metrics.entryGzipBytes} > main ${baseline.entryGzipBytes} + ${toleranceBytes}`,
    )
  }
  return violations
}
