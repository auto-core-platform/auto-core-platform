/** Turns a list of changed files into the checks that `npm run verify:changed` runs. Reads the repository, starts nothing. */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { REPO_ROOT, buildCheckCommand, buildNodeTestCommand, buildScriptCommand } from './check-catalog.mjs'
import { filesOfWorkspace, onlyExisting, splitForCommandLine } from './changed-files.mjs'
import { planLint } from './lint-changed.mjs'
import { FOLDER_READERS_WITHOUT_RULE, RULES, WIDELY_USED } from './verify-rules.mjs'

const API = 'apps/core-api'
const WEB = 'apps/core-web'
const SOURCE = /^(src|scripts)\/.*\.tsx?$/
const API_TEST = /^(src|scripts)\/.*\.spec\.ts$/
const WEB_TEST = /^(src|scripts)\/.*\.(test|spec)\.tsx?$/
const NODE_TEST = /^(tools|\.github\/scripts|apps\/core-web\/e2e-fullstack)\/.*\.test\.mjs$/
/** Starts bash scripts or a complete build. */
const CI_ONLY = new Set(FOLDER_READERS_WITHOUT_RULE.web)

/** Tracked and new files that contain one of the texts. */
function searchFiles(texts, pathspecs) {
  if (texts.length === 0) return []
  const patterns = texts.flatMap((text) => ['-e', text])
  const { status, stdout, stderr } = spawnSync('git', ['grep', '--untracked', '-lF', ...patterns, '--', ...pathspecs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  // 1 means no match.
  if (status !== 0 && status !== 1) throw new Error(`git grep failed: ${stderr}`)
  return stdout.split('\n').filter(Boolean)
}

/** The name that a test would use for the file. All migrations have the same file name, so their folder counts. */
function nameInTests(file) {
  return file.endsWith('/migration.sql') ? path.posix.basename(path.posix.dirname(file)) : path.posix.basename(file)
}

/** Tests that name a changed file, usually because they read it as text. */
function findTestsNaming(changedFiles) {
  const names = [...new Set(changedFiles.map(nameInTests))]
  // `./invoice.service.js` is an import, and imports are followed by the test runners.
  const quoted = names.flatMap((name) => [`${name}'`, `${name}"`, `${name}\``])
  return searchFiles(quoted, ['*.spec.ts', '*.test.ts', '*.test.tsx', '*.test.mjs'])
}

const matchingRules = (changedFiles) => RULES.filter((rule) => changedFiles.some((file) => rule.when.test(file)))
const collect = (rules, key) => [...new Set(rules.flatMap((rule) => rule[key] ?? []))]

/** Replaces `src/mcp/` by the tests below it. */
export function expandFolders(entries, workspace, pattern, listFiles = listTrackedFiles) {
  return entries.flatMap((entry) =>
    entry.endsWith('/') ? filesOfWorkspace(listFiles(`${workspace}/${entry}`), workspace, pattern) : [entry],
  )
}

function listTrackedFiles(folder) {
  const { stdout } = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '--', folder], { cwd: REPO_ROOT, encoding: 'utf8' })
  return onlyExisting([...new Set(stdout.split('\n').filter(Boolean))])
}

function selectTests({ changedFiles, naming, workspace, rules, key, pattern }) {
  const own = filesOfWorkspace(changedFiles, workspace, pattern)
  const named = filesOfWorkspace(naming, workspace, pattern)
  const guards = expandFolders(collect(rules, key), workspace, pattern)
  return [...new Set([...own, ...named, ...guards])].filter((file) => !CI_ONLY.has(file)).sort()
}

/** Changed source files whose importing tests are worth a local run, and those where CI has to do it. */
export function splitSources(changedFiles, workspace, testPattern, widelyUsed) {
  const sources = filesOfWorkspace(changedFiles, workspace, SOURCE).filter((file) => !testPattern.test(file))
  return { followed: sources.filter((file) => !widelyUsed.test(file)), wide: sources.filter((file) => widelyUsed.test(file)) }
}

/** Specs that load the complete API. Nearly every service belongs to it, so they run only when routes or access change. */
function wholeApiSpecs(tests, rules) {
  if (rules.some((rule) => rule.wholeApi)) return []
  const specs = searchFiles(['api-root.module.js', 'app.module.js'], [`${API}/src/*.spec.ts`])
  return filesOfWorkspace(specs, API, API_TEST).filter((file) => !tests.includes(file))
}

function apiTestCommands(selected, sources, rules) {
  const files = [...sources.followed, ...selected]
  if (files.length === 0) return { commands: [], leftOut: [] }
  const leftOut = sources.followed.length > 0 ? wholeApiSpecs(selected, rules) : []
  const ignore = leftOut.length > 0 ? ['--testPathIgnorePatterns', '/node_modules/', ...leftOut] : []
  const build = (part) => buildCheckCommand('api-test', ['--findRelatedTests', ...part, '--passWithNoTests', ...ignore])
  return { commands: splitForCommandLine(files).map(build), leftOut }
}

function webTestCommands(selected, sources) {
  const files = [...sources.followed, ...selected]
  return splitForCommandLine(files).map((part) => buildCheckCommand('web-test-related', part))
}

function typeCheckCommands(changedFiles) {
  const names = []
  if (filesOfWorkspace(changedFiles, API, /^(src|prisma)\/.*(?<!\.spec)\.(ts|prisma)$/).length > 0) names.push('api-types')
  if (filesOfWorkspace(changedFiles, API, /^(src|test|scripts|prisma)\/.*\.(ts|prisma)$/).length > 0) names.push('api-types-spec')
  if (filesOfWorkspace(changedFiles, WEB, /\.tsx?$/).length > 0) names.push('web-types')
  return names.map((name) => [buildCheckCommand(name)])
}

function contractCommands(rules) {
  if (!rules.some((rule) => rule.contract)) return []
  return ['openapi:check@core-api', 'api:types:check@core-web'].map((script) => [buildScriptCommand(script)])
}

function describeLeftOut(apiSources, webSources, apiLeftOut) {
  const notes = []
  const wide = [...apiSources.wide, ...webSources.wide]
  if (wide.length > 0) notes.push(`tests that import ${wide.join(', ')} (used by most of the app)`)
  if (apiLeftOut.length > 0) notes.push(`${apiLeftOut.length} specs that load the complete API`)
  return notes
}

/** Groups of checks, cheap ones first, and what is left to CI. */
export function planVerify(changedFiles, { quick = false } = {}) {
  const existing = onlyExisting(changedFiles)
  const rules = matchingRules(changedFiles)
  const naming = findTestsNaming(changedFiles)
  const apiSources = splitSources(existing, API, API_TEST, WIDELY_USED.api)
  const webSources = splitSources(existing, WEB, WEB_TEST, WIDELY_USED.web)
  const apiTests = selectTests({ changedFiles: existing, naming, workspace: API, rules, key: 'api', pattern: API_TEST })
  const webTests = selectTests({ changedFiles: existing, naming, workspace: WEB, rules, key: 'web', pattern: WEB_TEST })
  const nodeTests = [...new Set([...collect(rules, 'node'), ...[...existing, ...naming].filter((file) => NODE_TEST.test(file))])]
  const api = apiTestCommands(apiTests, apiSources, rules)
  const [quickLint, ...typedLint] = planLint(existing, { typed: true })
  const prepare = changedFiles.includes(`${API}/prisma/schema.prisma`) ? [buildCheckCommand('prisma-generate')] : []
  const guards = [...collect(rules, 'scripts').map(buildScriptCommand), ...(nodeTests.length > 0 ? [buildNodeTestCommand(nodeTests)] : [])]
  const groups = [prepare, [...quickLint, ...guards], [...api.commands, ...webTestCommands(webTests, webSources)]]
  const slow = [...typedLint, ...typeCheckCommands(changedFiles), ...contractCommands(rules), [buildCheckCommand('fallow')]]
  return {
    groups: (quick || changedFiles.length === 0 ? groups : [...groups, ...slow]).filter((group) => group.length > 0),
    leftToCi: describeLeftOut(apiSources, webSources, api.leftOut),
  }
}
