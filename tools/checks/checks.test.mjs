import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import { listChangedFiles, onlyExisting, splitForCommandLine } from './changed-files.mjs'
import { CHECKS, REPO_ROOT, buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { planLint } from './lint-changed.mjs'
import { SCENARIOS, formatRow, median, parseArguments } from './measure-baseline.mjs'
import { fitsBudget, listRequests, memoryBudgetMb, reserveMemory } from './memory-budget.mjs'
import { parseProcessRows, sumProcessTree, watchPeakMemory } from './process-memory.mjs'
import { checkEnv, formatMetrics, runCommand } from './run-check.mjs'
import { runSteps } from './run-steps.mjs'

const temp = mkdtempSync(path.join(os.tmpdir(), 'checks-test-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const freshDirectory = () => mkdtempSync(path.join(temp, 'case-'))

test('every check starts an existing file in an existing folder', () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    const { args, cwd } = buildCheckCommand(name, ['x'])
    assert.ok(existsSync(cwd), cwd)
    assert.ok(existsSync(args[check.nodeArgs?.length ?? 0]), `${name}: ${args}`)
    assert.equal(args.at(-1), 'x')
  }
})

test('rejects unknown checks and missing arguments', () => {
  assert.throws(() => buildCheckCommand('nope'), /Unknown check "nope"/)
  assert.throws(() => buildCheckCommand('toString'), /Unknown check/)
  assert.throws(() => buildCheckCommand('api-lint'), /needs arguments/)
})

test('runs the backend tests with the Node flags of the npm script', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'apps/core-api/package.json'), 'utf8'))
  assert.ok(scripts.test.startsWith(`node ${CHECKS['api-test'].nodeArgs.join(' ')} `), scripts.test)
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

test('only the local type-aware lint uses the native backend, and the caller can switch it off', () => {
  const BACKEND = 'TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND'
  const lint = buildCheckCommand('api-lint', ['x'])
  assert.deepEqual(checkEnv(lint, { A: '1' }), { A: '1', [BACKEND]: 'tsgo' })
  assert.equal(checkEnv(lint, { [BACKEND]: 'classic' })[BACKEND], 'classic')
  assert.deepEqual(checkEnv(lint, { CI: 'true' }), { CI: 'true' })
  const others = Object.keys(CHECKS).filter((name) => name !== 'api-lint')
  for (const name of others) assert.deepEqual(checkEnv(buildCheckCommand(name, ['x']), {}), {}, name)
})

test('CI and the npm scripts do not set a lint backend', () => {
  const pattern = 'EXPERIMENTAL_BACKEND|EXPERIMENTAL_backend'
  const { status, stdout } = spawnSync('git', ['grep', '-lE', pattern, '--', ':!docs', ':!tools/checks'], { cwd: REPO_ROOT, encoding: 'utf8' })
  // 1 means no match.
  assert.equal(status, 1, stdout)
})

test('a check gets its settings', async () => {
  const code = 'process.exit(process.env.DEMO_SETTING === "on" ? 0 : 4)'
  const command = { name: 'demo', cwd: temp, memoryMb: 1, env: { DEMO_SETTING: 'on' }, args: ['-e', code] }
  const env = { ...process.env }
  delete env.CI
  const options = { directory: freshDirectory(), metricsFile: path.join(freshDirectory(), 'metrics.jsonl') }
  assert.equal((await runCommand(command, { ...options, env })).exitCode, 0)
  assert.equal((await runCommand(command, { ...options, env: { ...env, CI: 'true' } })).exitCode, 4)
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
    for (const file of args.filter((arg) => /^[^*]*\.ts$/.test(arg))) {
      assert.ok(existsSync(path.join(REPO_ROOT, CHECKS[name].cwd, file)), file)
    }
  }
})

test('lists committed, changed, new and deleted files once', () => {
  const repoRoot = freshDirectory()
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], {
      cwd: repoRoot,
      stdio: 'pipe',
    })
  const write = (name, content) => writeFileSync(path.join(repoRoot, name), content)
  git('init', '-q', '-b', 'main')
  for (const name of ['same.ts', 'committed.ts', 'edited.ts', 'deleted.ts']) write(name, 'old\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  git('switch', '-q', '-c', 'work')
  write('committed.ts', 'new\n')
  git('commit', '-q', '-am', 'work')
  write('edited.ts', 'new\n')
  write('neu ä.ts', 'new\n')
  rmSync(path.join(repoRoot, 'deleted.ts'))
  const files = listChangedFiles({ repoRoot, base: 'main' })
  assert.deepEqual(files, ['committed.ts', 'deleted.ts', 'edited.ts', 'neu ä.ts'])
  assert.deepEqual(onlyExisting(files, repoRoot), ['committed.ts', 'edited.ts', 'neu ä.ts'])
})

test('splits long file lists without losing a file', () => {
  const files = Array.from({ length: 10 }, (_, index) => `file-${index}.ts`)
  const parts = splitForCommandLine(files, (file) => file.length + 3, 40)
  assert.ok(parts.length > 1)
  assert.ok(parts.every((part) => part.join('   ').length <= 40))
  assert.deepEqual(parts.flat(), files)
  assert.deepEqual(splitForCommandLine([]), [])
})

test('lint plan: quick checks first, type-aware ones only on request', () => {
  const names = (groups) => groups.map((group) => group.map((command) => command.name))
  const files = ['apps/core-api/src/a.ts', 'apps/core-api/src/a.spec.ts', 'apps/core-web/src/b.tsx', 'README.md']
  assert.deepEqual(names(planLint(files, { typed: false })), [['api-format', 'api-lint-fast', 'web-lint']])
  const typed = planLint(files, { typed: true })
  assert.deepEqual(names(typed), [['api-format', 'api-lint-fast', 'web-lint'], ['api-lint']])
  assert.deepEqual(typed[0][0].args.slice(-1), ['src/a.ts'])
  assert.deepEqual(typed[1][0].args.slice(-3), ['--no-warn-ignored', 'src/a.ts', 'src/a.spec.ts'])
  assert.deepEqual(names(planLint(['README.md'], { typed: true })), [[]])
})

test('the lint plan covers the files that CI lints and formats', () => {
  const read = (file) => readFileSync(path.join(REPO_ROOT, 'apps/core-api', file), 'utf8')
  assert.match(read('scripts/lint-sharded.mjs'), /const lintGlob = '\{src,test,scripts\}\/\*\*\/\*\.ts'/)
  const { scripts } = JSON.parse(read('package.json'))
  assert.ok(scripts['format:check'].endsWith('"src/**/*.ts" "!src/**/*.spec.ts" "!src/**/*.spec.support.ts"'))
})

test('an interrupted check stops waiting and leaves no reservation', async () => {
  const controller = new AbortController()
  const options = { directory: freshDirectory(), budgetMb: 100, pollMs: 5, log: () => {} }
  const releaseFirst = await reserveMemory({ name: 'first', memoryMb: 80 }, options)
  const second = reserveMemory({ name: 'second', memoryMb: 80 }, { ...options, signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  await assert.rejects(second, { name: 'AbortError' })
  releaseFirst()
  assert.deepEqual(readdirSync(options.directory), [])
})

test('stops after a group with a failure', async () => {
  const options = { env: { ...process.env, CI: 'true' }, metricsFile: path.join(freshDirectory(), 'metrics.jsonl') }
  const command = (name, code) => ({ name, cwd: temp, memoryMb: 1, args: ['-e', `process.exit(${code})`] })
  assert.equal(await runSteps([[command('a', 0), command('b', 0)], [], [command('c', 0)]], options), true)
  const marker = path.join(freshDirectory(), 'started')
  const late = { ...command('late', 0), args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`] }
  assert.equal(await runSteps([[command('a', 0), command('b', 1)], [late]], options), false)
  assert.equal(existsSync(marker), false)
})
