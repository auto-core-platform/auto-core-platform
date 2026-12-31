/** Turns a list of changed files into the checks that `npm run verify:changed` runs. Reads the repository, starts nothing. */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { FRONTEND_ONLY_LOCALE_NAMESPACES } from '../../.github/scripts/ci-path-filter.mjs'
import { filesOfWorkspace, onlyExisting, splitForCommandLine } from './changed-files.mjs'
import { REPO_ROOT, buildCheckCommand, buildNodeTestCommand, buildScriptCommand, buildToolCommand } from './check-catalog.mjs'
import { planLint } from './lint-changed.mjs'
import { CI_ONLY, NOT_ON_WINDOWS, RATCHETS, RULES, WIDELY_USED } from './verify-rules.mjs'

const API = 'apps/core-api'
const WEB = 'apps/core-web'
const SOURCE = /^(src|scripts)\/.*\.tsx?$/
const API_TEST = /^(src|scripts)\/.*\.spec\.ts$/
const WEB_TEST = /^(src|scripts)\/.*\.(test|spec)\.tsx?$/
const NODE_TEST = /^(tools|\.github\/scripts|apps\/core-web\/e2e-fullstack)\/.*\.test\.mjs$/
/** The test of this planner uses many file names as examples. */
const TEST_FILES = ['*.spec.ts', '*.test.ts', '*.test.tsx', '*.test.mjs', ':!tools/checks/verify-changed.test.mjs']
/** Data next to the code that reads it, for example Typst templates. */
const MODULE_DATA = /^(apps\/core-api\/(src\/.+?\/))(?:fixtures|assets|__snapshots__)\/(?!.*\.ts$)/
const INSTALLED_OR_CONFIG = /^(package(-lock)?\.json|(apps\/core-(?:api|web)\/)(package|tsconfig[\w.]*)\.json)$/
const MAX_NAMES = 10

/** Tracked and new files that contain one of the texts. */
function searchFiles(texts, pathspecs) {
  // Each text also needs `-e`.
  const parts = splitForCommandLine(texts.map((text) => ['-e', text]), ([, text]) => text.length + 6)
  return [...new Set(parts.flatMap((part) => grepFiles(part.flat(), pathspecs)))]
}

function grepFiles(patterns, pathspecs) {
  const { status, stdout, stderr, error } = spawnSync('git', ['grep', '--untracked', '-lF', ...patterns, '--', ...pathspecs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  // 1 means no match.
  if (status !== 0 && status !== 1) throw new Error(`git grep failed: ${error?.message ?? stderr}`)
  return stdout.split('\n').filter(Boolean)
}

/** The names that a test would use for the file. All migrations have the same file name, so their folder counts. */
function namesInTests(file) {
  const { base, dir, name } = path.posix.parse(file)
  if (base === 'migration.sql') return [path.posix.basename(dir)]
  // Jest does not know the files in test/, so it cannot follow these imports.
  const isTestHelper = file.startsWith(`${API}/test/`) && !file.endsWith('.e2e-spec.ts')
  return isTestHelper ? [base, `${path.posix.basename(dir)}/${name}.js`] : [base]
}

/** `./invoice.service.js` is an import, and imports are followed by the test runners. */
const quotedNames = (file) => namesInTests(file).flatMap((name) => [`${name}'`, `${name}"`, `${name}\``])

/** Tests that name a changed file, usually because they read it as text. */
function findTestsNaming(changedFiles) {
  return searchFiles([...new Set(changedFiles.flatMap(quotedNames))], TEST_FILES)
}

const isLocaleOfApi = (file) =>
  file.startsWith('locales/') && !FRONTEND_ONLY_LOCALE_NAMESPACES.includes(path.posix.basename(file, '.json'))

/** Specs that check texts of the locale files through the shared helper. */
function findLocaleSpecs(changedFiles) {
  return changedFiles.some(isLocaleOfApi) ? searchFiles(['locale-test-helpers'], [`${API}/src/*.spec.ts`]) : []
}

const matchingRules = (changedFiles) => RULES.filter((rule) => changedFiles.some((file) => rule.when.test(file)))
const collect = (rules, key) => [...new Set(rules.flatMap((rule) => rule[key] ?? []))]

/** Replaces `src/mcp/` by the tests below it. */
function expandFolders(entries, workspace, pattern) {
  return entries.flatMap((entry) =>
    entry.endsWith('/') ? filesOfWorkspace(listFiles(`${workspace}/${entry}`), workspace, pattern) : [entry],
  )
}

function listFiles(folder) {
  const { stdout } = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '--', folder], { cwd: REPO_ROOT, encoding: 'utf8' })
  return onlyExisting([...new Set(stdout.split('\n').filter(Boolean))])
}

function selectTests({ files, entries, workspace, pattern }) {
  const named = filesOfWorkspace(files, workspace, pattern)
  const guards = expandFolders(entries, workspace, pattern)
  return [...new Set([...named, ...guards])].sort()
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

function planApiTests({ changedFiles, existing, naming, rules }) {
  const { followed, wide } = splitSources(existing, API, API_TEST, WIDELY_USED.api)
  const setup = filesOfWorkspace(existing, API, WIDELY_USED.apiTestSetup)
  const moduleFolders = changedFiles.map((file) => file.match(MODULE_DATA)?.[2]).filter(Boolean)
  const selected = selectTests({
    files: [...existing, ...naming, ...findLocaleSpecs(changedFiles)],
    entries: [...collect(rules, 'api'), ...moduleFolders],
    workspace: API,
    pattern: API_TEST,
  })
  const leftOut = followed.length > 0 ? wholeApiSpecs(selected, rules) : []
  const ignore = leftOut.length > 0 ? ['--testPathIgnorePatterns', '/node_modules/', ...leftOut] : []
  const build = (part) => buildCheckCommand('api-test', ['--findRelatedTests', ...part, '--passWithNoTests', ...ignore])
  return { commands: splitForCommandLine([...followed, ...selected]).map(build), wide: [...wide, ...setup], leftOut }
}

function planWebTests({ existing, naming, rules }) {
  const { followed, wide } = splitSources(existing, WEB, WEB_TEST, WIDELY_USED.web)
  const selected = selectTests({ files: [...existing, ...naming], entries: collect(rules, 'web'), workspace: WEB, pattern: WEB_TEST })
  const files = [...followed, ...selected.filter((file) => file !== CI_ONLY)]
  const build = (part) => buildCheckCommand('web-test-related', part)
  return { commands: splitForCommandLine(files).map(build), wide, needsBuild: selected.filter((file) => file === CI_ONLY) }
}

function planNodeTests({ existing, naming, rules, platform }) {
  const found = [...collect(rules, 'node'), ...[...existing, ...naming].filter((file) => NODE_TEST.test(file))]
  const files = [...new Set(found)].sort()
  const skipped = platform === 'win32' ? files.filter((file) => NOT_ON_WINDOWS.has(file)) : []
  const run = files.filter((file) => !skipped.includes(file))
  return { commands: run.length > 0 ? [buildNodeTestCommand(run)] : [], skipped }
}

const planRatchets = (base) => RATCHETS.map((file) => buildToolCommand(file, ['--base', base]))

function planTypeChecks(changedFiles) {
  const configOf = (workspace) =>
    changedFiles.some((file) => {
      const match = file.match(INSTALLED_OR_CONFIG)
      return match !== null && (match[3] ?? `${workspace}/`) === `${workspace}/`
    })
  const has = (workspace, pattern) => configOf(workspace) || filesOfWorkspace(changedFiles, workspace, pattern).length > 0
  const names = []
  if (has(API, /^(src|prisma)\/.*(?<!\.spec)\.(ts|prisma)$/)) names.push('api-types')
  if (has(API, /^(src|test|scripts|prisma)\/.*\.(m?ts|prisma)$/)) names.push('api-types-spec')
  if (has(WEB, /\.tsx?$/)) names.push('web-types')
  return names.map((name) => [buildCheckCommand(name)])
}

function planContract(rules) {
  if (!rules.some((rule) => rule.contract)) return []
  const check = (name, args, memoryMb) => [{ ...buildToolCommand('tools/checks/check-generated.mjs', args, memoryMb), name }]
  return [
    check('openapi', [`${API}/openapi/openapi.json`, 'openapi:generate', 'core-api'], 5632),
    check('api-types-of-web', [`${WEB}/src/api/generated/openapi.ts`, 'api:types:generate', 'core-web'], 1024),
  ]
}

/** Changed files that no rule, test or test runner knows. Lint and Fallow may still see them. */
function findUncovered(changedFiles, naming) {
  const known = (file) =>
    RULES.some((rule) => rule.when.test(file)) ||
    MODULE_DATA.test(file) ||
    INSTALLED_OR_CONFIG.test(file) ||
    NODE_TEST.test(file) ||
    SOURCE.test(file.replace(/^apps\/core-(api|web)\//, ''))
  const candidates = changedFiles.filter((file) => !known(file))
  if (candidates.length === 0) return []
  const texts = onlyExisting(naming).map((file) => readFileSync(path.join(REPO_ROOT, file), 'utf8'))
  return candidates.filter((file) => !quotedNames(file).some((name) => texts.some((text) => text.includes(name))))
}

function listNames(files) {
  const more = files.length - MAX_NAMES
  return files.slice(0, MAX_NAMES).join(', ') + (more > 0 ? ` and ${more} more` : '')
}

function describeLeftOut({ wide, wholeApi, needsBuild, skipped, uncovered, locales }) {
  const notes = []
  if (wide.length > 0) notes.push(`tests that import ${listNames(wide)} (used by most of the app)`)
  if (wholeApi.length > 0) notes.push(`${wholeApi.length} specs that load the complete API`)
  if (locales.length > 0) notes.push(`backend tests that read ${listNames(locales)} through a service`)
  if (needsBuild.length > 0) notes.push(`${listNames(needsBuild)} (starts a complete build)`)
  if (skipped.length > 0) notes.push(`${listNames(skipped)} (not possible on Windows)`)
  if (uncovered.length > 0) notes.push(`no local test knows ${listNames(uncovered)}`)
  return notes
}

/** Groups of checks, cheap ones first, and what is left to CI. `base` is the commit that the allowlists are compared with. */
export function planVerify(changedFiles, { quick = false, base = 'origin/main', platform = process.platform } = {}) {
  if (changedFiles.length === 0) return { groups: [], leftToCi: [] }
  const rules = matchingRules(changedFiles)
  const context = { changedFiles, existing: onlyExisting(changedFiles), naming: findTestsNaming(changedFiles), rules, platform }
  const api = planApiTests(context)
  const web = planWebTests(context)
  const node = planNodeTests(context)
  const [quickLint, ...typedLint] = planLint(context.existing, { typed: true })
  const scripts = collect(rules, 'scripts').map((script) => buildScriptCommand(script))
  const tools = collect(rules, 'tools').map((file) => buildToolCommand(file))
  const groups = [
    changedFiles.includes(`${API}/prisma/schema.prisma`) ? [buildCheckCommand('prisma-generate')] : [],
    [...quickLint, ...planRatchets(base), ...scripts, ...tools, ...node.commands],
    [...api.commands, ...web.commands],
  ]
  const slow = [...typedLint, ...planTypeChecks(changedFiles), ...planContract(rules), [buildCheckCommand('fallow')]]
  return {
    groups: (quick ? groups : [...groups, ...slow]).filter((group) => group.length > 0),
    leftToCi: describeLeftOut({
      wide: [...api.wide, ...web.wide],
      wholeApi: api.leftOut,
      needsBuild: web.needsBuild,
      skipped: node.skipped,
      uncovered: findUncovered(changedFiles, context.naming),
      locales: changedFiles.filter(isLocaleOfApi),
    }),
  }
}
