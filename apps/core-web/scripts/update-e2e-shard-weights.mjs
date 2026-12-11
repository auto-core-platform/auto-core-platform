import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { discoverUiSmokeSpecs } from './run-e2e-sharded.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultWeightsPath = path.join(scriptDir, 'e2e-shard-weights.json')

/**
 * Sums the measured test time per spec file (seconds) from Playwright JSON reports.
 *
 * Reports are read in the given order. A test counts once, with the duration of its first result in the
 * first report that ran it, so a retry run (attempt-2) does not add the time of a test a second time.
 * Keys are spec paths relative to apps/core-web (`e2e/foo.spec.ts`), the key format of e2e-shard-weights.json.
 */
export function collectFileDurations(reports) {
  const seenTests = new Set()
  const secondsByFile = {}
  for (const report of reports) {
    for (const spec of listSpecs(report.suites ?? [])) {
      for (const test of spec.tests ?? []) {
        addFirstResult(secondsByFile, seenTests, spec, test)
      }
    }
  }
  return secondsByFile
}

/** All specs of a suite tree, nested describes included. */
function listSpecs(suites) {
  return suites.flatMap((suite) => [...(suite.specs ?? []), ...listSpecs(suite.suites ?? [])])
}

function addFirstResult(secondsByFile, seenTests, spec, test) {
  const duration = test.results?.[0]?.duration
  const testKey = `${test.projectName}|${spec.id}`
  if (typeof duration !== 'number' || seenTests.has(testKey)) return
  seenTests.add(testKey)
  const file = `e2e/${spec.file}`
  secondsByFile[file] = (secondsByFile[file] ?? 0) + duration / 1000
}

/**
 * Builds the weights file content: one entry per discovered spec, in whole seconds (at least 1).
 * A spec without a measurement keeps its previous weight; without either it is left out and the
 * shard runner uses its default weight. Entries for deleted specs are dropped.
 */
export function buildShardWeights(specs, secondsByFile, previousWeights = {}) {
  const weights = {}
  for (const spec of [...specs].sort()) {
    const measured = secondsByFile[spec]
    if (typeof measured === 'number') {
      weights[spec] = Math.max(1, Math.round(measured))
    } else if (typeof previousWeights[spec] === 'number') {
      weights[spec] = previousWeights[spec]
    }
  }
  return weights
}

/** Expands report arguments: a `.json` file, or a directory whose `.json` files (recursively, sorted) are reports. */
export function expandReportPaths(paths) {
  const files = []
  for (const candidate of paths) {
    if (statSync(candidate).isDirectory()) {
      const nested = readdirSync(candidate, { withFileTypes: true })
        .map((entry) => path.join(candidate, entry.name))
        .sort()
      files.push(...expandReportPaths(nested.filter((entry) => statSync(entry).isDirectory() || entry.endsWith('.json'))))
    } else {
      files.push(candidate)
    }
  }
  return files
}

function parseArgs(argv) {
  const options = { out: defaultWeightsPath, reports: [] }
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--out') {
      options.out = argv[index + 1]
      index += 1
    } else {
      options.reports.push(argv[index])
    }
  }
  if (options.reports.length === 0) {
    throw new Error('Usage: update-e2e-shard-weights.mjs [--out <weights.json>] <report.json | report-dir>...')
  }
  return options
}

function main() {
  const { out, reports } = parseArgs(process.argv.slice(2))
  const reportFiles = expandReportPaths(reports)
  const parsed = reportFiles.map((file) => JSON.parse(readFileSync(file, 'utf8')))
  const secondsByFile = collectFileDurations(parsed)
  const specs = discoverUiSmokeSpecs()
  const previousWeights = JSON.parse(readFileSync(defaultWeightsPath, 'utf8'))
  const weights = buildShardWeights(specs, secondsByFile, previousWeights)

  writeFileSync(out, `${JSON.stringify(weights, null, 2)}\n`, 'utf8')
  const measured = specs.filter((spec) => typeof secondsByFile[spec] === 'number').length
  const totalSeconds = Object.values(weights).reduce((sum, value) => sum + value, 0)
  console.log(
    `Wrote ${Object.keys(weights).length} weights to ${out} from ${reportFiles.length} report(s): ` +
      `${measured}/${specs.length} specs measured, ${totalSeconds}s cumulative test time.`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
