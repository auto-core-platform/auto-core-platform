import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWithinShardBounds, packWeightedShards, parseShardSpec } from '../../../tools/ci-shard-lib.mjs'
import { isPrSelected, listTaggedTests } from '../../../tools/golden-tags-lib.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultWebRoot = path.resolve(scriptDir, '..')
const defaultWeightsPath = path.join(scriptDir, 'e2e-shard-weights.json')
const playwrightCli = path.resolve(defaultWebRoot, '../../node_modules/@playwright/test/cli.js')
const DEFAULT_SPEC_WEIGHT = 15
/** Separator of a --test-list line: `[project] › file › describe › title`. */
const TITLE_SEPARATOR = ' \u203a '

export const UI_SMOKE_PROJECTS = [
  '--project=chromium',
  '--project=chromium-mobile',
  '--project=chromium-dev-server',
  '--project=chromium-pwa',
]

function isUiSmokeSpecEntry(entry) {
  return entry.isFile() && entry.name.endsWith('.spec.ts') && !entry.name.endsWith('.visual.spec.ts')
}

function isExcludedSpecDir(name) {
  return name === 'visual' || name === '__screenshots__'
}

/**
 * Recursively discovers Playwright UI smoke specs under `apps/core-web/e2e`,
 * excluding visual regression specs (`e2e/visual/**` and `*.visual.spec.ts`).
 */
export function discoverUiSmokeSpecs(webRoot = defaultWebRoot) {
  const e2eDir = path.join(webRoot, 'e2e')
  const discovered = []

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory() && !isExcludedSpecDir(entry.name)) {
        walk(fullPath)
      } else if (isUiSmokeSpecEntry(entry)) {
        discovered.push(path.relative(webRoot, fullPath).replaceAll('\\', '/'))
      }
    }
  }

  walk(e2eDir)
  return discovered.sort()
}

export function loadShardWeights(weightsPath = defaultWeightsPath) {
  return JSON.parse(readFileSync(weightsPath, 'utf8'))
}

/**
 * Longest-Processing-Time (LPT) greedy bin-packing so heavy specs land in different shards.
 * Deterministic tie-break by lexicographical spec path.
 */
export function assignBalancedShards(files, shardCount, weights = {}, defaultWeight = DEFAULT_SPEC_WEIGHT) {
  return packWeightedShards(files, shardCount, (file) => file, weights, defaultWeight).map((bin) =>
    bin.sort(),
  )
}

/** Converts `e2e/foo.spec.ts` into `foo.spec.ts` (relative to playwright.config.ts `testDir: './e2e'`). */
export function toTestListEntries(files) {
  return files.map((file) => file.replace(/^e2e\//, ''))
}

/**
 * Normalizes the changed spec list (UI_SMOKE_CHANGED_SPECS, space or newline separated, repo-relative or
 * relative to apps/core-web) to the UI smoke specs that still exist, as `e2e/foo.spec.ts`.
 */
export function parseChangedSpecs(value, knownSpecs) {
  const known = new Set(knownSpecs)
  const specs = (value ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((file) => file.replaceAll('\\', '/').replace(/^apps\/core-web\//, ''))
    .filter((file) => known.has(file))
  return [...new Set(specs)].sort()
}

/**
 * Pull-request selection as weighted --test-list units, from a `playwright test --list --reporter=json` report:
 * every changed spec as a whole file (all its tests, all projects), plus each @golden-* or @smoke test of the
 * other files as its own `[project] › file › titles` line. A test's weight is its file's weight divided by
 * the file's test count, so the shards are balanced like the full run.
 *
 * @returns {{ units: string[], weights: Record<string, number>, testCount: number }}
 */
export function selectPullRequestUnits(report, changedSpecs, fileWeights = {}, defaultWeight = DEFAULT_SPEC_WEIGHT) {
  const tests = collectListedTests(report)
  const testsPerFile = new Map()
  for (const test of tests) testsPerFile.set(test.file, (testsPerFile.get(test.file) ?? 0) + 1)
  const weightOf = (file) => (typeof fileWeights[file] === 'number' ? fileWeights[file] : defaultWeight)

  const changed = new Set(changedSpecs)
  const units = []
  const weights = {}
  let testCount = 0
  for (const file of changedSpecs) {
    const unit = toTestListEntries([file])[0]
    units.push(unit)
    weights[unit] = weightOf(file)
    testCount += testsPerFile.get(file) ?? 0
  }
  for (const test of tests) {
    if (changed.has(test.file) || !isPrSelected(test)) continue
    // --test-list splits on the separator and trims each title, so such a title cannot be addressed on its own:
    // run its whole file instead.
    const unit = test.titlePath.some((title) => title.includes('\u203a') || title !== title.trim())
      ? toTestListEntries([test.file])[0]
      : `[${test.project}]${TITLE_SEPARATOR}${toTestListEntries([test.file])[0]}${TITLE_SEPARATOR}${test.titlePath.join(TITLE_SEPARATOR)}`
    if (unit in weights) continue
    units.push(unit)
    weights[unit] = weightOf(test.file) / testsPerFile.get(test.file)
    testCount += 1
  }
  return { units, weights, testCount }
}

/** One entry per (project, test) of a JSON listing, with paths relative to apps/core-web. */
function collectListedTests(report) {
  return listTaggedTests(report).map((test) => ({ ...test, file: `e2e/${test.file}` }))
}

function listUiSmokeTests(webRoot) {
  const result = spawnSync(process.execPath, [playwrightCli, 'test', '--list', '--reporter=json', ...UI_SMOKE_PROJECTS], {
    cwd: webRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: process.env,
  })
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '')
    throw new Error(`playwright test --list failed with status ${result.status}`)
  }
  const report = JSON.parse(result.stdout)
  if (report.errors?.length) {
    throw new Error(`playwright test --list reported errors: ${JSON.stringify(report.errors)}`)
  }
  return report
}

function parsePositionalShardArgs(argv) {
  const index = Number(argv[0])
  const count = Number(argv[1])
  if (!isWithinShardBounds(index, count)) {
    throw new RangeError(`Invalid shard arguments ${argv[0]} ${argv[1]}: expected 1 <= index <= count.`)
  }
  return { index, count, extraArgs: argv.slice(2) }
}

export function parseShardArgs(argv) {
  const shardFlag = argv.find((arg) => arg.startsWith('--shard='))
  if (shardFlag) {
    return { ...parseShardSpec(shardFlag), extraArgs: argv.filter((arg) => arg !== shardFlag) }
  }
  if (argv.length >= 2 && /^\d+$/.test(argv[0]) && /^\d+$/.test(argv[1])) {
    return parsePositionalShardArgs(argv)
  }
  throw new RangeError('Expected shard arguments: <index> <count> or --shard=<index>/<count>.')
}

/** Splits the run into shards: `full` runs every UI smoke spec, `pr` the tagged tests plus changed specs. */
export function planShard({ mode, index, count, changedSpecs = '', webRoot = defaultWebRoot, weights, listTests }) {
  const specs = discoverUiSmokeSpecs(webRoot)
  if (mode === 'full') {
    const selected = assignBalancedShards(specs, count, weights)[index - 1] ?? []
    return {
      entries: toTestListEntries(selected),
      estimatedSec: selected.reduce((sum, file) => sum + (weights[file] ?? DEFAULT_SPEC_WEIGHT), 0),
      summary: `${selected.length} spec files`,
    }
  }
  if (mode !== 'pr') {
    throw new RangeError(`Invalid UI_SMOKE_MODE ${mode}: expected full or pr.`)
  }
  const changed = parseChangedSpecs(changedSpecs, specs)
  const { units, weights: unitWeights, testCount } = selectPullRequestUnits(listTests(webRoot), changed, weights)
  const selected = packWeightedShards(units, count, (unit) => unit, unitWeights, DEFAULT_SPEC_WEIGHT)[index - 1] ?? []
  return {
    entries: selected,
    estimatedSec: Math.round(selected.reduce((sum, unit) => sum + unitWeights[unit], 0)),
    summary:
      `${selected.length} of ${units.length} entries (PR mode: @golden-*/@smoke tests plus ${changed.length} changed spec files, ` +
      `${testCount} tests across all shards)`,
  }
}

function runShardedPlaywright() {
  const { index, count, extraArgs } = parseShardArgs(process.argv.slice(2))
  const mode = process.env.UI_SMOKE_MODE || 'full'
  const { entries, estimatedSec, summary } = planShard({
    mode,
    index,
    count,
    changedSpecs: process.env.UI_SMOKE_CHANGED_SPECS,
    weights: loadShardWeights(defaultWeightsPath),
    listTests: listUiSmokeTests,
  })
  if (entries.length === 0) {
    throw new Error(`No Playwright UI smoke tests assigned to shard ${index}/${count} (${mode} mode).`)
  }
  console.log(`Playwright UI smoke shard ${index}/${count}: ${summary} (est. ${estimatedSec}s cumulative test time).`)

  const listDir = mkdtempSync(path.join(tmpdir(), 'pw-shard-'))
  const listFile = path.join(listDir, 'test-list.txt')
  writeFileSync(listFile, `${entries.join('\n')}\n`, 'utf8')

  try {
    const result = spawnSync(
      process.execPath,
      [playwrightCli, 'test', ...UI_SMOKE_PROJECTS, '--test-list', listFile, ...extraArgs],
      { cwd: defaultWebRoot, env: process.env, stdio: 'inherit' },
    )
    if (result.error) {
      throw result.error
    }
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(listDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runShardedPlaywright()
}
