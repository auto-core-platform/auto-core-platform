import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultWebRoot = path.resolve(scriptDir, '..')
const defaultWeightsPath = path.join(scriptDir, 'e2e-shard-weights.json')

export const UI_SMOKE_PROJECTS = [
  '--project=chromium',
  '--project=chromium-mobile',
  '--project=chromium-dev-server',
  '--project=chromium-pwa',
]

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
      if (entry.isDirectory()) {
        if (entry.name === 'visual' || entry.name === '__screenshots__') {
          continue
        }
        walk(fullPath)
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.spec.ts') &&
        !entry.name.endsWith('.visual.spec.ts')
      ) {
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
export function assignBalancedShards(files, shardCount, weights = {}, defaultWeight = 15) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new RangeError(`Invalid shard count: ${shardCount}`)
  }

  const sorted = [...files].sort((a, b) => {
    const wa = weights[a] ?? defaultWeight
    const wb = weights[b] ?? defaultWeight
    if (wb !== wa) return wb - wa
    return a.localeCompare(b)
  })

  const bins = Array.from({ length: shardCount }, () => ({ load: 0, files: [] }))

  for (const file of sorted) {
    let bestIdx = 0
    for (let i = 1; i < bins.length; i += 1) {
      if (bins[i].load < bins[bestIdx].load) {
        bestIdx = i
      }
    }
    bins[bestIdx].files.push(file)
    bins[bestIdx].load += weights[file] ?? defaultWeight
  }

  return bins.map((bin) => bin.files.sort())
}

/** Converts `e2e/foo.spec.ts` into `foo.spec.ts` (relative to playwright.config.ts `testDir: './e2e'`). */
export function toTestListEntries(files) {
  return files.map((file) => file.replace(/^e2e\//, ''))
}

export function parseShardArgs(argv) {
  const shardFlag = argv.find((arg) => arg.startsWith('--shard='))
  if (shardFlag) {
    const match = /^--shard=(\d+)\/(\d+)$/.exec(shardFlag)
    const index = Number(match?.[1])
    const count = Number(match?.[2])
    if (!match || count < 1 || index < 1 || index > count) {
      throw new RangeError(`Invalid ${shardFlag}: expected --shard=<index>/<count> with 1 <= index <= count.`)
    }
    return {
      index,
      count,
      extraArgs: argv.filter((arg) => arg !== shardFlag),
    }
  }

  if (argv.length >= 2 && /^\d+$/.test(argv[0]) && /^\d+$/.test(argv[1])) {
    const index = Number(argv[0])
    const count = Number(argv[1])
    if (count < 1 || index < 1 || index > count) {
      throw new RangeError(`Invalid shard arguments ${argv[0]} ${argv[1]}: expected 1 <= index <= count.`)
    }
    return { index, count, extraArgs: argv.slice(2) }
  }

  throw new RangeError('Expected shard arguments: <index> <count> or --shard=<index>/<count>.')
}

function runShardedPlaywright() {
  const { index, count, extraArgs } = parseShardArgs(process.argv.slice(2))
  const specs = discoverUiSmokeSpecs(defaultWebRoot)
  const weights = loadShardWeights(defaultWeightsPath)
  const shards = assignBalancedShards(specs, count, weights)
  const selected = shards[index - 1]
  if (!selected || selected.length === 0) {
    throw new Error(`No Playwright UI smoke specs assigned to shard ${index}/${count}.`)
  }

  const totalEstimatedSec = selected.reduce((sum, file) => sum + (weights[file] ?? 15), 0)
  console.log(
    `Playwright UI smoke shard ${index}/${count}: ${selected.length} spec files (est. ${totalEstimatedSec}s cumulative test time).`,
  )

  const listDir = mkdtempSync(path.join(tmpdir(), 'pw-shard-'))
  const listFile = path.join(listDir, 'test-list.txt')
  writeFileSync(listFile, `${toTestListEntries(selected).join('\n')}\n`, 'utf8')

  const playwrightCli = path.resolve(defaultWebRoot, '../../node_modules/@playwright/test/cli.js')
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
