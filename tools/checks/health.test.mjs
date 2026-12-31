import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { CHECKS, REPO_ROOT } from './check-catalog.mjs'
import { isKnownPass, passKey, rememberPass } from './reuse-pass.mjs'
import { runCommand } from './run-check.mjs'

const temp = mkdtempSync(path.join(os.tmpdir(), 'health-test-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const read = (file) => readFileSync(path.join(REPO_ROOT, file), 'utf8')

function createRepo() {
  const repoRoot = mkdtempSync(path.join(temp, 'repo-'))
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repoRoot,
      stdio: 'pipe',
    })
  const write = (name, content) => writeFileSync(path.join(repoRoot, name), content)
  git('init', '-q', '-b', 'main')
  write('a.ts', '1\n')
  git('add', '.')
  git('commit', '-q', '-m', 'one')
  git('switch', '-q', '-c', 'work')
  return { repoRoot, git, write }
}

test('package.json, lockfile, CI and the config name one Fallow version', () => {
  const version = JSON.parse(read('package.json')).devDependencies.fallow
  assert.match(version, /^\d+\.\d+\.\d+$/, 'an exact version')
  const [, comment, input] = read('.github/workflows/build.yaml').match(/uses: fallow-rs\/fallow@\w+ # v(\S+)[\s\S]*?\bversion: (\S+)/)
  assert.deepEqual({ comment, input }, { comment: version, input: version })
  assert.equal(JSON.parse(read('.fallowrc.json')).minimumVersion, version)
  const { packages } = JSON.parse(read('package-lock.json'))
  const platforms = Object.entries(packages).filter(([name]) => name.startsWith('node_modules/@fallow-cli/'))
  assert.equal(platforms.length, Object.keys(packages['node_modules/fallow'].optionalDependencies).length)
  for (const [name, entry] of [['fallow', packages['node_modules/fallow']], ...platforms]) assert.equal(entry.version, version, name)
})

test('the local audit has the gate of CI and never downloads a tool', () => {
  assert.deepEqual(CHECKS.fallow.args, ['audit', '--base', 'origin/main', '--gate', 'new-only'])
  assert.match(read('.github/workflows/build.yaml'), /uses: fallow-rs\/fallow@[\s\S]*?\bgate: new-only/)
  for (const file of ['agents.md', 'package.json', 'tools/checks/check-catalog.mjs']) assert.doesNotMatch(read(file), /fallow@\d/, file)
})

test('a pass is known only for the same commit, base, arguments and a clean tree', () => {
  const { repoRoot, git, write } = createRepo()
  const file = path.join(temp, 'passes.json')
  const command = { name: 'fallow', cwd: '.', args: ['audit', '--base', 'main'] }
  const options = { repoRoot, env: {} }
  const known = (changed = {}, env = {}) => isKnownPass(command, passKey({ ...command, ...changed }, { repoRoot, env }), file)
  assert.equal(known(), false)
  rememberPass(command, passKey(command, options), file, options)
  assert.equal(known(), true)
  assert.equal(known({ args: ['audit', '--base', 'main', '--gate', 'all'] }), false)
  assert.equal(known({}, { CI: 'true' }), false)
  assert.equal(known({}, { FALLOW_PRODUCTION: '1' }), false)
  write('new.ts', '1\n')
  assert.equal(known(), false)
  rmSync(path.join(repoRoot, 'new.ts'))
  assert.equal(known(), true)
  git('commit', '-q', '--allow-empty', '-m', 'two')
  assert.equal(known(), false)
  git('reset', '-q', '--hard', 'HEAD~1')
  assert.equal(known(), true)
  git('branch', '-q', 'other')
  git('switch', '-q', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'main moved')
  git('switch', '-q', 'work')
  assert.equal(known(), false)
})

test('nothing is kept when the tree changed during the run', () => {
  const { repoRoot, write } = createRepo()
  const file = path.join(temp, 'changed.json')
  const command = { name: 'fallow', cwd: '.', args: [] }
  const options = { repoRoot, env: {} }
  const key = passKey(command, options)
  write('a.ts', '2\n')
  rememberPass(command, key, file, options)
  assert.equal(existsSync(file), false)
})

test('the plain audit is reused, one with arguments of the caller runs every time', async () => {
  const { repoRoot } = createRepo()
  const folder = mkdtempSync(path.join(temp, 'reuse-'))
  const count = path.join(folder, 'runs')
  const command = {
    name: 'demo',
    reusePass: true,
    extraArgs: [],
    cwd: temp,
    memoryMb: 1,
    args: ['-e', `require('fs').appendFileSync(${JSON.stringify(count)}, 'x')`],
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CI' && !/^fallow_/i.test(name)))
  const options = { repoRoot, env, metricsFile: path.join(folder, 'metrics.jsonl'), passesFile: path.join(folder, 'passes.json') }
  await runCommand(command, options)
  assert.deepEqual(await runCommand(command, options), { name: 'demo', exitCode: 0, reused: true })
  assert.equal(readFileSync(count, 'utf8'), 'x')
  await runCommand({ ...command, extraArgs: ['--coverage', 'x.json'] }, options)
  assert.equal(readFileSync(count, 'utf8'), 'xx')
})

test('CI always runs the audit', async () => {
  const marker = path.join(temp, 'runs')
  const command = {
    name: 'demo',
    reusePass: true,
    cwd: temp,
    memoryMb: 1,
    args: ['-e', `require('fs').appendFileSync(${JSON.stringify(marker)}, 'x')`],
  }
  const options = { env: { ...process.env, CI: 'true' }, metricsFile: path.join(temp, 'metrics.jsonl') }
  await runCommand(command, options)
  await runCommand(command, options)
  assert.equal(readFileSync(marker, 'utf8'), 'xx')
})
