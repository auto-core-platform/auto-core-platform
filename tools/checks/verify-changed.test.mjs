import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { GROWTH_ALLOWLISTS } from '../allowlist-growth-lib.mjs'
import { checkGenerated } from './check-generated.mjs'
import { REPO_ROOT } from './check-catalog.mjs'
import { planVerify, splitSources } from './plan-verify.mjs'
import { FOLDER_READERS_WITHOUT_RULE, NOT_ON_WINDOWS, RATCHETS, RULES, WIDELY_USED } from './verify-rules.mjs'

const WORKSPACES = { api: 'apps/core-api', web: 'apps/core-web' }
/** Reading a folder, or calling one of the shared scanners. */
const READS_FOLDERS =
  /\breaddir(Sync)?\b|\bopendir|\bglob(Sync)?\(|import\.meta\.glob|production-sources|\.scan(\.spec\.support)?\.js|collect\w*(Files|Sources)|(list|read|walk)\w*(Files|Sources|Dir)\w*\(|check-[\w-]+\.mjs/

const inRepo = (...parts) => path.join(REPO_ROOT, ...parts)
const readJson = (file) => JSON.parse(readFileSync(inRepo(file), 'utf8'))
const entriesOf = (key) => [...RULES.flatMap((rule) => rule[key] ?? []), ...FOLDER_READERS_WITHOUT_RULE[key]]
const flatPlan = (files, options) => planVerify(files, options).groups.flat()
const namesOf = (files, options) => flatPlan(files, options).map((command) => command.name)
const argumentsOf = (files, name) => flatPlan(files).filter((command) => command.name === name).flatMap((command) => command.extraArgs)

function assertPlanned(files, name, expected) {
  const planned = argumentsOf(files, name)
  for (const entry of expected) assert.ok(planned.includes(entry), `${files}: ${name} without ${entry}`)
}

test('the rules name existing tests, scripts and files', () => {
  for (const [key, workspace] of Object.entries(WORKSPACES)) {
    for (const entry of entriesOf(key)) assert.ok(existsSync(inRepo(workspace, entry)), `${workspace}/${entry}`)
  }
  for (const script of RULES.flatMap((rule) => rule.scripts ?? [])) {
    const [name, workspace] = script.split('@')
    const { scripts } = readJson(workspace ? `apps/${workspace}/package.json` : 'package.json')
    assert.ok(Object.hasOwn(scripts, name), script)
  }
  for (const file of [...RATCHETS, ...RULES.flatMap((rule) => [...(rule.node ?? []), ...(rule.tools ?? [])])]) assert.ok(existsSync(inRepo(file)), file)
})

test('every test that scans folders has a rule', () => {
  for (const [key, workspace] of Object.entries(WORKSPACES)) {
    const entries = entriesOf(key)
    const hasRule = (file) => entries.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))
    const listed = execFileSync('git', ['ls-files', '--', `${workspace}/src`, `${workspace}/scripts`], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    const missing = listed
      .split('\n')
      .filter((file) => /\.(spec|test)\.tsx?$/.test(file) && existsSync(inRepo(file)))
      .filter((file) => READS_FOLDERS.test(readFileSync(inRepo(file), 'utf8')))
      .map((file) => file.slice(workspace.length + 1))
      .filter((file) => !hasRule(file))
    assert.deepEqual(missing, [], `Add these ${workspace} tests to tools/checks/verify-rules.mjs`)
  }
})

test('ESLint config: its architecture tests', () => {
  assertPlanned(['apps/core-api/eslint.config.mjs'], 'api-test-related', [
    'scripts/backend-ci-eslint.spec.ts',
    'scripts/eslint-architecture.spec.ts',
    'scripts/eslint-fast-config.spec.ts',
    'scripts/eslint-production-files.spec.ts',
    'scripts/eslint-vitest-rules.spec.ts',
  ])
})

test('permissions: all permission tests, also the ones that load the complete API', () => {
  const plan = planVerify(['apps/core-api/src/permissions/route-inventory.ts'])
  const { extraArgs } = plan.groups.flat().find((command) => command.name === 'api-test-related')
  assert.ok(extraArgs.includes('src/permissions/permission-coverage.spec.ts'))
  assert.ok(extraArgs.includes('src/permissions/decision-matrix.spec.ts'))
  assert.ok(!extraArgs.some((argument) => argument.startsWith('--exclude')))
})

test('Prisma: tenant isolation, raw SQL and the generated client', () => {
  const schema = ['apps/core-api/prisma/schema.prisma']
  const isolation = ['src/prisma/tenant-isolation-raw-sql.spec.ts', 'src/prisma/tenant-isolation.extension.spec.ts']
  assert.equal(namesOf(schema)[0], 'prisma-generate')
  assert.ok(namesOf(schema).includes('lint:prisma-tenant@core-api'))
  assertPlanned(schema, 'api-test-related', [...isolation, 'src/prisma/tenant-composite-fk-guard.spec.ts'])
  assertPlanned(['apps/core-api/src/prisma/tenant-isolation.extension.ts'], 'api-test-related', isolation)
})

test('controllers, DTOs and MCP: route guards and the API contract', () => {
  const controller = ['apps/core-api/src/customer/customer.controller.ts']
  assertPlanned(controller, 'api-test-related', ['src/customer/customer.controller.ts', 'src/permissions/permission-coverage.spec.ts'])
  for (const name of ['openapi', 'api-types-of-web']) assert.ok(namesOf(controller).includes(name), name)
  assertPlanned(['apps/core-api/src/mcp/mcp.controller.ts'], 'api-test-related', [
    'src/mcp/mcp-docs-coverage.contract.spec.ts',
    'src/permissions/mcp-tool-role-parity.spec.ts',
  ])
})

test('services: related tests and source guards, without the specs that load the complete API', () => {
  const file = 'apps/core-api/src/customer/customer.service.ts'
  assertPlanned([file], 'api-test-related', ['src/customer/customer.service.ts', 'src/prisma/tenant-isolation-raw-sql.spec.ts'])
  const planned = argumentsOf([file], 'api-test-related')
  assert.ok(planned.includes('--exclude=src/permissions/permission-coverage.spec.ts'))
  assert.match(planVerify([file]).leftToCi.join(), /specs that load the complete API/)
})

test('workflows and frontend files', () => {
  assertPlanned(['.github/workflows/build.yaml'], 'api-test-related', ['scripts/backend-ci-eslint.spec.ts'])
  assert.ok(namesOf(['.github/workflows/build.yaml']).includes('ci-path-filter:test'))
  const component = ['apps/core-web/src/components/AddItemDialog.tsx']
  assertPlanned(component, 'web-test-related', ['src/components/AddItemDialog.tsx', 'src/features/actions/registry-parity.test.ts'])
  assert.ok(namesOf(component).includes('web-types'))
})

test('files that most of the app uses are left to CI by name', () => {
  const files = ['apps/core-web/src/lib/utils.ts', 'apps/core-web/src/pages/a.tsx', 'apps/core-web/src/pages/a.test.tsx']
  const { followed, wide } = splitSources(files, 'apps/core-web', /\.test\.tsx?$/, WIDELY_USED.web)
  assert.deepEqual({ followed, wide }, { followed: ['src/pages/a.tsx'], wide: ['src/lib/utils.ts'] })
  assert.match(planVerify(['apps/core-web/src/components/ui/button.tsx']).leftToCi.join(), /button\.tsx/)
})

test('cheap checks come first, --quick leaves out the slow ones, no change means no check', () => {
  const file = ['apps/core-api/src/customer/customer.service.ts']
  const order = ['api-format', 'api-test-related', 'api-lint', 'api-types', 'api-types-spec', 'fallow'].map((name) => namesOf(file).indexOf(name))
  assert.ok(!order.includes(-1))
  assert.deepEqual(order, order.toSorted((a, b) => a - b))
  const quick = namesOf(file, { quick: true })
  assert.ok(quick.includes('api-test-related') && quick.includes('api-lint-fast'))
  for (const slow of ['api-lint', 'api-types', 'fallow']) assert.ok(!quick.includes(slow), slow)
  assert.deepEqual(planVerify([]), { groups: [], leftToCi: [] })
})

test('the allowlists are compared with the merge base for every change', () => {
  const plan = planVerify(['README.md'], { base: 'abc' }).groups.flat()
  for (const name of ['check-allowlist-growth', 'check-interaction-baselines', 'check-spec-quality']) {
    assert.deepEqual(plan.find((command) => command.name === name).args.slice(-2), ['--base', 'abc'])
  }
  for (const { file } of GROWTH_ALLOWLISTS) assert.ok(existsSync(inRepo(file)), file)
})

test('Windows leaves out the tests that need bash or python3 and says so', () => {
  const needsShell = execFileSync('git', ['grep', '-lE', "'bash'|'python3'|#!/usr/bin/env", '--', '*.test.mjs'], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && file !== 'tools/checks/verify-changed.test.mjs')
  assert.deepEqual(needsShell.sort(), [...NOT_ON_WINDOWS].sort())
  const schema = ['apps/core-api/prisma/schema.prisma']
  const testsOn = (platform) => flatPlan(schema, { platform }).find((command) => command.name === 'node-tests').args
  assert.ok(testsOn('linux').includes('tools/tenant-restore/recovery.test.mjs'))
  assert.ok(!testsOn('win32').includes('tools/tenant-restore/recovery.test.mjs'))
  assert.ok(testsOn('win32').includes('tools/tenant-restore/tenant-schema.test.mjs'))
  assert.match(planVerify(schema, { platform: 'win32' }).leftToCi.join(), /recovery\.test\.mjs/)
  for (const file of readJson('package.json').scripts['tenant-restore:verify'].match(/\S+\.test\.mjs/g)) {
    assert.ok(testsOn('linux').includes(file), file)
  }
})

test('error catalog, texts, templates and test helpers select their specs', () => {
  assert.ok(namesOf(['apps/core-api/src/common/errors/catalog/workshop.json']).includes('error-codes:check'))
  const locale = ['locales/de/pdf.json']
  assertPlanned(locale, 'api-test-related', ['src/vehicle-stock/kaufvertrag/kaufvertrag-pdf.document.spec.ts'])
  assert.match(planVerify(locale).leftToCi.join(), /locales\/de\/pdf\.json/)
  assertPlanned(['apps/core-api/src/pdf-typst/assets/templates/standard-v1/brand.typ'], 'api-test-related', ['src/pdf-typst/typst-compile.spec.ts'])
  const helper = argumentsOf(['apps/core-api/test/support/supplier-e-invoice-samples.ts'], 'api-test-related')
  assert.ok(helper.some((file) => file.startsWith('src/e-invoice/inbound/')), helper.join())
  assert.match(planVerify(['apps/core-api/test/vitest-setup.ts']).leftToCi.join(), /vitest-setup/)
})

test('packages and compiler options start the type checks, unknown files are named', () => {
  const types = ['api-types', 'api-types-spec', 'web-types']
  const planned = (file) => namesOf([file]).filter((name) => types.includes(name))
  assert.deepEqual(planned('package-lock.json'), types)
  assert.deepEqual(planned('apps/core-web/tsconfig.app.json'), ['web-types'])
  assert.deepEqual(planned('apps/core-api/tsconfig.spec.json'), ['api-types', 'api-types-spec'])
  assert.deepEqual(planned('apps/core-api/scripts/is-direct-run.d.mts'), ['api-types-spec'])
  assert.match(planVerify(['.firebaserc']).leftToCi.join(), /no local test knows \.firebaserc/)
})

test('only the test that starts a build is left out, and it is named', () => {
  assertPlanned(['apps/core-api/openapi/openapi.json'], 'web-test-related', ['scripts/e2e-shell-api-defaults.test.ts'])
  const buildTest = ['apps/core-web/scripts/runtime-flags.production-build.test.ts']
  assert.ok(!argumentsOf(buildTest, 'web-test-related').includes('scripts/runtime-flags.production-build.test.ts'))
  assert.match(planVerify(buildTest).leftToCi.join(), /starts a complete build/)
})

test('a very large change still gets a plan', () => {
  const files = Array.from({ length: 1500 }, (_, index) => `docs/internal/not-there-${index}.md`)
  assert.ok(namesOf(files).includes('fallow'))
})

test('a generated file is compared with the file on disk', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'generated-'))
  const file = path.join(folder, 'openapi.json')
  const generate = (content) => () => {
    writeFileSync(file, content)
    return 0
  }
  try {
    writeFileSync(file, 'a\r\n')
    assert.equal(checkGenerated(file, generate('a\n')), 0)
    assert.equal(checkGenerated(file, generate('b\n')), 1)
    assert.equal(checkGenerated(file, () => 7), 7)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
