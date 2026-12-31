import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import yaml from 'js-yaml'
import {
  ALL_TRUE_OUTPUTS,
  FRONTEND_ONLY_LOCALE_NAMESPACES,
  classifyChangedPaths,
  listPullRequestPaths,
  planShards,
  planUiSmoke,
  runCiPathFilterCli,
} from './ci-path-filter.mjs'

test('frontend-only PR skips backend, docker, and infra while keeping frontend and api_contract_code', () => {
  assert.deepEqual(
    classifyChangedPaths(['apps/core-web/src/pages/DashboardPage.tsx']),
    {
      backend: false,
      frontend: true,
      docker: false,
      infra: false,
      api_contract_code: true,
      einvoice_validator: false,
    },
  )
})

test('backend-only PR skips frontend and infra while enabling backend, docker, and api_contract_code', () => {
  assert.deepEqual(
    classifyChangedPaths(['apps/core-api/src/invoices/invoices.service.ts']),
    {
      backend: true,
      frontend: false,
      docker: true,
      infra: false,
      api_contract_code: true,
      einvoice_validator: false,
    },
  )
})

test('docs-only PR disables all heavy domain jobs', () => {
  assert.deepEqual(
    classifyChangedPaths(['docs/internal/01-ADR/0001-test.md', 'README.md', 'docs-site/intro.mdx']),
    {
      backend: false,
      frontend: false,
      docker: false,
      infra: false,
      api_contract_code: false,
      einvoice_validator: false,
    },
  )
})

test('infra-only PR runs only infrastructure validation', () => {
  assert.deepEqual(classifyChangedPaths(['infra/main.tf']), {
    backend: false,
    frontend: false,
    docker: false,
    infra: true,
    api_contract_code: false,
    einvoice_validator: false,
  })
})

const BACKEND_AND_FRONTEND = {
  backend: true,
  frontend: true,
  docker: true,
  infra: false,
  api_contract_code: true,
  einvoice_validator: false,
}

const FRONTEND_LOCALE = {
  backend: false,
  frontend: true,
  docker: false,
  infra: false,
  api_contract_code: false,
  einvoice_validator: false,
}

test('shared lockfiles and locales that core-api reads trigger both backend and frontend', () => {
  const backendNamespaces = [
    'email',
    'enums',
    'errors',
    'finance',
    'integrations',
    'inventory',
    'nav',
    'pdf',
    'seedMaster',
    'settings',
    'workshop',
  ]
  const localeFiles = backendNamespaces.flatMap((namespace) => [`locales/de/${namespace}.json`, `locales/en/${namespace}.json`])
  for (const path of ['package-lock.json', 'package.json', '.nvmrc', ...localeFiles]) {
    assert.deepEqual(classifyChangedPaths([path]), BACKEND_AND_FRONTEND, path)
  }
})

test('locales that core-api never reads trigger only the frontend', () => {
  for (const namespace of FRONTEND_ONLY_LOCALE_NAMESPACES) {
    for (const language of ['de', 'en']) {
      const path = `locales/${language}/${namespace}.json`
      assert.deepEqual(classifyChangedPaths([path]), FRONTEND_LOCALE, path)
    }
  }
  assert.deepEqual(classifyChangedPaths(['locales/de/common.json', 'locales/de/errors.json']), BACKEND_AND_FRONTEND)
})

test('unknown locale namespaces, languages and nested files keep the backend jobs', () => {
  for (const path of [
    'locales/de/newNamespace.json',
    'locales/fr/common.json',
    'locales/common.json',
    'locales/de/common.json.bak',
    'locales/de/nested/common.json',
    'locales/de/vehicleStocks.json',
  ]) {
    assert.deepEqual(classifyChangedPaths([path]), BACKEND_AND_FRONTEND, path)
  }
})

test('the e-invoice validator image runs only for its own directory, next to the backend jobs', () => {
  for (const path of [
    'apps/core-api/einvoice-validator/Dockerfile',
    'apps/core-api/einvoice-validator/KositValidatorService.java',
    'apps/core-api/einvoice-validator/bundles/xrechnung-cii-3.0.2/scenarios.xml',
  ]) {
    assert.deepEqual(
      classifyChangedPaths([path]),
      { ...BACKEND_AND_FRONTEND, frontend: false, einvoice_validator: true },
      path,
    )
  }
  assert.equal(classifyChangedPaths(['apps/core-api/Dockerfile']).einvoice_validator, false)
  assert.equal(classifyChangedPaths(['infra/einvoice-validator/main.tf']).einvoice_validator, false)
})

test('error code catalog and registry trigger both backend and frontend', () => {
  for (const path of [
    'apps/core-api/src/common/errors/catalog/workshop.json',
    'apps/core-api/src/common/errors/public-error-code-registry.generated.json',
  ]) {
    assert.deepEqual(classifyChangedPaths([path]), BACKEND_AND_FRONTEND, path)
  }
})

test('.cursor/Dockerfile triggers backend and docker, while .cursor rules stay docs-only', () => {
  assert.deepEqual(classifyChangedPaths(['.cursor/Dockerfile']), {
    backend: true,
    frontend: false,
    docker: true,
    infra: false,
    api_contract_code: true,
    einvoice_validator: false,
  })
  assert.deepEqual(classifyChangedPaths(['.cursor/rules/pr-lifecycle.mdc']), {
    backend: false,
    frontend: false,
    docker: false,
    infra: false,
    api_contract_code: false,
    einvoice_validator: false,
  })
})

test('changes to the local check runner need no app jobs', () => {
  assert.deepEqual(
    classifyChangedPaths(['tools/checks/run-check.mjs', '.github/workflows/check-baseline.yaml']),
    Object.fromEntries(Object.keys(ALL_TRUE_OUTPUTS).map((key) => [key, false])),
  )
})

test('fails closed on empty lists, build.yaml edits, and unrecognized paths', () => {
  assert.deepEqual(classifyChangedPaths([]), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['.github/workflows/build.yaml']), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['.github/actions/setup-workspace/action.yml']), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['some-new-root-file.ts']), ALL_TRUE_OUTPUTS)
})

test('non-pull_request events always enable all jobs', () => {
  for (const eventName of ['push', 'merge_group', 'workflow_dispatch']) {
    const outputs = runCiPathFilterCli(
      { GITHUB_EVENT_NAME: eventName },
      { changedPaths: ['README.md', 'locales/de/common.json'] },
    )
    assert.deepEqual(outputs, ALL_TRUE_OUTPUTS)
  }
})

test('golden-tag guard, flaky test guards and the full UI workflow count as frontend', () => {
  for (const file of ['tools/check-e2e-flake.mjs', 'tools/e2e-flake-lib.mjs', '.github/workflows/ui-burn-in.yaml', 'tools/flaky-report-lib.mjs', '.github/workflows/flaky-report.yaml', 'tools/check-golden-tags.mjs', 'tools/golden-tags-lib.mjs', '.github/workflows/ui-e2e-full.yaml']) {
    assert.deepEqual(classifyChangedPaths([file]), { ...classifyChangedPaths(['apps/core-web/src/main.tsx']) }, file)
  }
})

test('UI smoke runs the full suite outside pull requests, on more shards in the merge queue', () => {
  for (const [eventName, shards] of [['merge_group', 18], ['push', 6], ['workflow_dispatch', 6]]) {
    assert.deepEqual(planUiSmoke(eventName, ['apps/core-web/e2e/a.spec.ts']), {
      ui_smoke_mode: 'full',
      ui_smoke_shards: JSON.stringify(Array.from({ length: shards }, (_, index) => index + 1)),
      ui_smoke_changed_specs: '',
    })
  }
})

test('main skips the UI suite only after a passed merge queue run of the same commit', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-path-filter-'))
  try {
    const plan = (env) => {
      const outputFile = path.join(dir, 'output')
      rmSync(outputFile, { force: true })
      assert.deepEqual(runCiPathFilterCli({ ...env, GITHUB_OUTPUT: outputFile }), ALL_TRUE_OUTPUTS)
      return readFileSync(outputFile, 'utf8').split('\n').filter((line) => /^ui_smoke_(mode|shards)=/.test(line))
    }
    assert.deepEqual(plan({ GITHUB_EVENT_NAME: 'push', CI_QUEUE_PASSED: 'true' }), ['ui_smoke_mode=baseline', 'ui_smoke_shards=[1]'])
    // The lookup failed, found no run, or was skipped.
    for (const passed of ['false', '', undefined]) {
      assert.deepEqual(plan({ GITHUB_EVENT_NAME: 'push', CI_QUEUE_PASSED: passed }), ['ui_smoke_mode=full', 'ui_smoke_shards=[1,2,3,4,5,6]'])
    }
    assert.equal(plan({ GITHUB_EVENT_NAME: 'merge_group', CI_QUEUE_PASSED: 'true' })[0], 'ui_smoke_mode=full')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('without the UI suite the job still builds and publishes the bundle baseline of main', () => {
  const { steps } = yaml.load(readFileSync(new URL('../workflows/build.yaml', import.meta.url), 'utf8')).jobs['frontend-e2e']
  const conditionOf = (name) => steps.find((step) => step.name === name).if
  assert.equal(conditionOf('Run Playwright UI smoke tests'), "needs.changes.outputs.ui_smoke_mode != 'baseline'")
  assert.equal(conditionOf('Build the PWA for the startup baseline'), "needs.changes.outputs.ui_smoke_mode == 'baseline'")
  for (const name of ['Measure main startup baseline (pwa)', 'Publish main startup baseline (pwa)']) {
    assert.equal(conditionOf(name), "matrix.shard == 1 && github.ref == 'refs/heads/main'")
  }
})

test('UI smoke on a pull request lists the changed UI specs, without visual and full-stack specs', () => {
  assert.deepEqual(
    planUiSmoke('pull_request', [
      'apps/core-web/e2e/nested/b.spec.ts',
      'apps/core-web/e2e/a.spec.ts',
      'apps/core-web/e2e/visual/pages.visual.spec.ts',
      'apps/core-web/e2e/utils/mock-factories.ts',
      'apps/core-web/e2e-fullstack/flow.spec.ts',
      'apps/core-web/src/main.tsx',
    ]),
    { ui_smoke_mode: 'pr', ui_smoke_shards: '[1,2,3]', ui_smoke_changed_specs: 'e2e/a.spec.ts e2e/nested/b.spec.ts' },
  )
  assert.equal(planUiSmoke('pull_request', ['README.md']).ui_smoke_changed_specs, '')
})

test('UI smoke adds PR shards for heavy changed specs, up to 8', () => {
  const spec = (name) => `apps/core-web/e2e/${name}.spec.ts`
  const weights = { 'e2e/light.spec.ts': 50, 'e2e/heavy.spec.ts': 900, 'e2e/huge.spec.ts': 5000 }
  // 920 s base + 50 s -> 3 shards (the minimum)
  assert.equal(planUiSmoke('pull_request', [spec('light')], weights).ui_smoke_shards, '[1,2,3]')
  // 920 + 900 = 1820 s -> 5 shards of at most 450 s
  assert.equal(planUiSmoke('pull_request', [spec('heavy')], weights).ui_smoke_shards, '[1,2,3,4,5]')
  // capped at 8 shards
  assert.equal(planUiSmoke('pull_request', [spec('huge')], weights).ui_smoke_shards, '[1,2,3,4,5,6,7,8]')
  // a spec without a weight counts with the 24 s default
  assert.equal(planUiSmoke('pull_request', [spec('new')], {}).ui_smoke_shards, '[1,2,3]')
})

test('the CLI writes the domain and UI smoke outputs to GITHUB_OUTPUT', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-path-filter-'))
  try {
    const outputFile = path.join(dir, 'output')
    runCiPathFilterCli(
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: outputFile },
      { changedPaths: ['apps/core-web/e2e/a.spec.ts'], fileWeights: {} },
    )
    const lines = readFileSync(outputFile, 'utf8').trim().split('\n')
    assert.ok(lines.includes('frontend=true'))
    assert.ok(lines.includes('ui_smoke_mode=pr'))
    assert.ok(lines.includes('ui_smoke_shards=[1,2,3]'))
    assert.ok(lines.includes('ui_smoke_changed_specs=e2e/a.spec.ts'))
    assert.ok(lines.includes('backend_unit_shards=[1,2,3,4,5]'))
    assert.ok(lines.includes('pdf_image_targets=["worker","api"]'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a manual run can use the shards of another event and still runs every job', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-path-filter-'))
  try {
    const outputFile = path.join(dir, 'output')
    const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', CI_SHARD_PLAN: 'pull_request', GITHUB_OUTPUT: outputFile }
    assert.deepEqual(runCiPathFilterCli(env), ALL_TRUE_OUTPUTS)
    assert.ok(readFileSync(outputFile, 'utf8').includes(`backend_e2e_shards=${planShards('pull_request').backend_e2e_shards}\n`))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a merge queue entry has at most 36 jobs at once, because GitHub runs 180 at once and the queue builds 5 entries', () => {
  const shards = Object.values({ ...planShards('merge_group'), ui: planUiSmoke('merge_group', []).ui_smoke_shards })
  const sharded = shards.reduce((sum, list) => sum + JSON.parse(list).length, 0)
  const workflow = yaml.load(readFileSync(new URL('../workflows/build.yaml', import.meta.url), 'utf8'))
  const single = Object.values(workflow.jobs).filter((job) => !job.strategy && !job.if?.includes("== 'pull_request'") && !job.if?.startsWith('failure()'))
  // The path filter job is done before the others start, the two gate jobs start after them, and Terraform ends after 10 s.
  assert.ok(sharded + single.length - 4 <= 180 / 5, `${sharded} sharded and ${single.length} single jobs`)
})

test('every event lints the backend in at least two parts, because one process runs out of memory (8 GB)', () => {
  for (const event of ['pull_request', 'merge_group', 'push', 'workflow_dispatch'])
    assert.ok(JSON.parse(planShards(event).backend_lint_shards).length >= 2, event)
})

test('the changed files of a pull request come from its merge commit, with both names of a renamed file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ci-path-filter-'))
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' })
  const commit = (name) => {
    writeFileSync(path.join(dir, name), name)
    git('add', '-A')
    git('commit', '-m', name)
  }
  try {
    git('init', '-b', 'main')
    commit('old-name.ts')
    git('checkout', '-b', 'pr')
    renameSync(path.join(dir, 'old-name.ts'), path.join(dir, 'new-name.ts'))
    commit('added.ts')
    // Without a merge commit the target branch is unknown.
    assert.throws(() => listPullRequestPaths(dir))
    git('checkout', 'main')
    commit('only-on-main.ts')
    git('merge', '--no-ff', '-m', 'merge', 'pr')
    assert.deepEqual(listPullRequestPaths(dir).sort(), ['added.ts', 'new-name.ts', 'old-name.ts'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
