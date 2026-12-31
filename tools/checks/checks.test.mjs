import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { CHECKS, REPO_ROOT, buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { SCENARIOS, formatRow, median, parseArguments } from './measure-baseline.mjs'
import { fitsBudget, listRequests, memoryBudgetMb, reserveMemory } from './memory-budget.mjs'
import { parseProcessRows, sumProcessTree, watchPeakMemory } from './process-memory.mjs'
import { formatMetrics, runCommand } from './run-check.mjs'

const temp = mkdtempSync(path.join(os.tmpdir(), 'checks-test-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const freshDirectory = () => mkdtempSync(path.join(temp, 'case-'))
const npmEnv = { npm_execpath: '/npm-cli.js' }

test('every check starts an existing file in an existing folder', () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    const { args, cwd } = buildCheckCommand(name, ['x'], npmEnv)
    assert.ok(existsSync(cwd), cwd)
    if (!check.npmExec) assert.ok(existsSync(args[check.nodeArgs?.length ?? 0]), `${name}: ${args}`)
    assert.equal(args.at(-1), 'x')
  }
})

test('rejects unknown checks and missing arguments', () => {
  assert.throws(() => buildCheckCommand('nope'), /Unknown check "nope"/)
  assert.throws(() => buildCheckCommand('toString'), /Unknown check/)
  assert.throws(() => buildCheckCommand('api-lint'), /needs arguments/)
  assert.throws(() => buildCheckCommand('fallow', [], {}), /through npm/)
})

test('runs the backend tests with the Node flags of the npm script', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'apps/core-api/package.json'), 'utf8'))
  assert.ok(scripts.test.startsWith(`node ${CHECKS['api-test'].nodeArgs.join(' ')} `), scripts.test)
})

test('Fallow runs in the version that CI uses', () => {
  const workflow = readFileSync(path.join(REPO_ROOT, '.github/workflows/build.yaml'), 'utf8')
  const version = workflow.match(/uses: fallow-rs\/fallow@[\s\S]*?\bversion: (\S+)/)?.[1]
  assert.equal(CHECKS.fallow.npmExec, `fallow@${version}`)
})

test('a run that is alone always starts, others must fit budget and free memory', () => {
  const request = { memoryMb: 4000, budgetMb: 6000, freeMb: 9000 }
  assert.equal(fitsBudget({ ...request, memoryMb: 99_000, holders: [] }), true)
  assert.equal(fitsBudget({ ...request, holders: [{ memoryMb: 2000, startedAt: 1 }] }), true)
  assert.equal(fitsBudget({ ...request, holders: [{ memoryMb: 2001, startedAt: 1 }] }), false)
  assert.equal(fitsBudget({ ...request, freeMb: 3999, holders: [{ memoryMb: 1, startedAt: 1 }] }), false)
})

test('free memory that a check started just now will use is not free', () => {
  const request = { memoryMb: 4000, budgetMb: 20_000, freeMb: 7000 }
  assert.equal(fitsBudget({ ...request, holders: [{ memoryMb: 4000, startedAt: Date.now() }] }), false)
  assert.equal(fitsBudget({ ...request, holders: [{ memoryMb: 4000, startedAt: Date.now() - 120_000 }] }), true)
})

test('the budget is a share of the memory unless it is set', () => {
  assert.equal(memoryBudgetMb({}, 10_000 * 1024 * 1024), 6000)
  assert.equal(memoryBudgetMb({ ACP_CHECK_MEMORY_MB: '1234' }), 1234)
  assert.equal(memoryBudgetMb({ ACP_CHECK_MEMORY_MB: 'x' }, 10_000 * 1024 * 1024), 6000)
})

test('forgets reservations of ended processes, old ones and broken files', () => {
  const directory = freshDirectory()
  const now = Date.now()
  const write = (name, content) => writeFileSync(path.join(directory, `${name}.json`), content)
  write('alive', JSON.stringify({ name: 'alive', pid: process.pid, memoryMb: 1, since: now }))
  write('dead', JSON.stringify({ name: 'dead', pid: 2 ** 30, memoryMb: 1, since: now }))
  write('old', JSON.stringify({ name: 'old', pid: process.pid, memoryMb: 1, since: now - 3 * 60 * 60 * 1000 }))
  write('broken', '{')
  assert.deepEqual(listRequests(directory, now).map((request) => request.name), ['alive'])
  assert.deepEqual(readdirSync(directory), ['alive.json'])
})

test('checks that do not fit start one after the other in the order of arrival', async () => {
  const messages = []
  const started = []
  const options = { directory: freshDirectory(), budgetMb: 100, pollMs: 5, log: (message) => messages.push(message) }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 60))
  const start = (name, memoryMb) =>
    reserveMemory({ name, memoryMb }, options).then((release) => {
      started.push(name)
      return release
    })
  const releaseFirst = await start('first', 60)
  const large = start('large', 80)
  await pause()
  // Would fit next to the first one, but must not overtake the large one.
  const small = start('small', 30)
  await pause()
  assert.deepEqual(started, ['first'])
  assert.match(messages[0], /^large waits for memory\. Before it: first \(process \d+, 60 MB\)$/)
  releaseFirst()
  const releaseLarge = await large
  await pause()
  assert.deepEqual(started, ['first', 'large'])
  releaseLarge()
  const releaseSmall = await small
  releaseSmall()
  assert.deepEqual(readdirSync(options.directory), [])
})

test('recognises the started file through a link', () => {
  const directory = freshDirectory()
  const file = path.join(REPO_ROOT, 'tools/checks/is-main.mjs')
  const link = path.join(directory, 'link')
  symlinkSync(path.dirname(file), link, 'junction')
  const url = pathToFileURL(file).href
  assert.equal(isMain(url, path.join(link, 'is-main.mjs')), true)
  assert.equal(isMain(url, import.meta.filename), false)
  assert.equal(isMain(url, ''), false)
})

test('adds up a process and everything below it', () => {
  const rows = parseProcessRows('  1 0 10\r\n 2 1 20\n3 2 30\n4 0 40\nnoise\n')
  assert.equal(sumProcessTree(rows, 1), 60)
  assert.equal(sumProcessTree(rows, 4), 40)
  assert.equal(sumProcessTree(rows, 99), 0)
})

test('measures the memory of a running process', { timeout: 60_000 }, async () => {
  const sampled = Promise.withResolvers()
  const stop = watchPeakMemory(process.pid, { onSample: sampled.resolve })
  // PowerShell needs a few seconds for its first sample.
  const keepAlive = setInterval(() => {}, 1000)
  await sampled.promise
  clearInterval(keepAlive)
  assert.ok(stop() > 10)
})

test('returns the exit code and records time and memory', async () => {
  const metricsFile = path.join(freshDirectory(), 'sub', 'metrics.jsonl')
  const command = { name: 'demo', cwd: temp, memoryMb: 1, args: ['-e', 'setTimeout(() => process.exit(3), 50)'] }
  const metrics = await runCommand(command, { env: { ...process.env, CI: 'true' }, metricsFile })
  assert.equal(metrics.exitCode, 3)
  assert.equal(metrics.interrupted, false)
  assert.ok(metrics.durationMs >= 50)
  assert.deepEqual(JSON.parse(readFileSync(metricsFile, 'utf8')), metrics)
})

test('formats results', () => {
  const run = { name: 'api-lint', exitCode: 0, durationMs: 1500, waitedMs: 0, peakMemoryMb: 700 }
  assert.equal(formatMetrics(run), '[check] api-lint: passed, 1.5 s, peak 700 MB')
  assert.equal(
    formatMetrics({ ...run, exitCode: 1, waitedMs: 4200, peakMemoryMb: null }),
    '[check] api-lint: failed (exit 1), 1.5 s, peak ? MB, waited 4 s',
  )
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1]), 2.5)
  const runs = [run, { ...run, durationMs: 2500, peakMemoryMb: 900 }, { ...run, durationMs: 3500, exitCode: 1 }]
  assert.equal(formatRow('x', runs), '| x | 1.5 | 3.0 | 2 | 900 | 0, 1 |')
  assert.equal(formatRow('x', [run]), '| x | 1.5 | - | 0 | 700 | 0 |')
})

test('the baseline rejects unknown scenarios and run counts', () => {
  assert.equal(parseArguments(['types-api', '5']).runCount, 5)
  for (const argv of [[], ['nope'], ['toString'], ['types-api', '0'], ['types-api', 'abc']]) {
    assert.throws(() => parseArguments(argv), /Usage/)
  }
})

test('the baseline workflow measures every scenario and the scenarios use existing files', () => {
  const workflow = readFileSync(fileURLToPath(new URL('../../.github/workflows/check-baseline.yaml', import.meta.url)), 'utf8')
  const { scenario } = yaml.load(workflow).jobs.measure.strategy.matrix
  assert.deepEqual(scenario.toSorted(), Object.keys(SCENARIOS).sort())
  for (const [name, ...args] of Object.values(SCENARIOS)) {
    for (const file of args.filter((arg) => arg.endsWith('.ts'))) {
      assert.ok(existsSync(path.join(REPO_ROOT, CHECKS[name].cwd, file)), file)
    }
  }
})
