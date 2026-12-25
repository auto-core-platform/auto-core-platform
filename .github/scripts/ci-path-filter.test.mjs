import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ALL_TRUE_OUTPUTS, classifyChangedPaths, planUiSmoke, runCiPathFilterCli } from './ci-path-filter.mjs'

test('frontend-only PR skips backend, docker, and infra while keeping frontend and api_contract_code', () => {
  assert.deepEqual(
    classifyChangedPaths(['apps/core-web/src/pages/DashboardPage.tsx']),
    {
      backend: false,
      frontend: true,
      docker: false,
      infra: false,
      api_contract_code: true,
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
  })
})

test('shared lockfiles and locales trigger both backend and frontend', () => {
  for (const path of ['package-lock.json', 'package.json', '.nvmrc', 'locales/de/common.json']) {
    assert.deepEqual(classifyChangedPaths([path]), {
      backend: true,
      frontend: true,
      docker: true,
      infra: false,
      api_contract_code: true,
    })
  }
})

test('error code catalog and registry trigger both backend and frontend', () => {
  for (const path of [
    'apps/core-api/src/common/errors/catalog/workshop.json',
    'apps/core-api/src/common/errors/public-error-code-registry.generated.json',
  ]) {
    assert.deepEqual(classifyChangedPaths([path]), {
      backend: true,
      frontend: true,
      docker: true,
      infra: false,
      api_contract_code: true,
    })
  }
})

test('.cursor/Dockerfile triggers backend and docker, while .cursor rules stay docs-only', () => {
  assert.deepEqual(classifyChangedPaths(['.cursor/Dockerfile']), {
    backend: true,
    frontend: false,
    docker: true,
    infra: false,
    api_contract_code: true,
  })
  assert.deepEqual(classifyChangedPaths(['.cursor/rules/pr-lifecycle.mdc']), {
    backend: false,
    frontend: false,
    docker: false,
    infra: false,
    api_contract_code: false,
  })
})

test('fails closed on empty lists, build.yaml edits, and unrecognized paths', () => {
  assert.deepEqual(classifyChangedPaths([]), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['.github/workflows/build.yaml']), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['.github/actions/setup-workspace/action.yml']), ALL_TRUE_OUTPUTS)
  assert.deepEqual(classifyChangedPaths(['some-new-root-file.ts']), ALL_TRUE_OUTPUTS)
})

test('non-pull_request events always enable all jobs', () => {
  const outputs = runCiPathFilterCli(
    { GITHUB_EVENT_NAME: 'push' },
    { changedPaths: ['README.md'] },
  )
  assert.deepEqual(outputs, ALL_TRUE_OUTPUTS)
})

test('golden-tag guard, flaky test guards and the full UI workflow count as frontend', () => {
  for (const file of ['tools/check-e2e-flake.mjs', 'tools/e2e-flake-lib.mjs', '.github/workflows/ui-burn-in.yaml', 'tools/flaky-report-lib.mjs', '.github/workflows/flaky-report.yaml', 'tools/check-golden-tags.mjs', 'tools/golden-tags-lib.mjs', '.github/workflows/ui-e2e-full.yaml']) {
    assert.deepEqual(classifyChangedPaths([file]), { ...classifyChangedPaths(['apps/core-web/src/main.tsx']) }, file)
  }
})

test('UI smoke runs the full suite outside pull requests, on more shards in the merge queue', () => {
  const elsewhere = '[1,2,3,4,5,6]'
  for (const [eventName, shards] of [['merge_group', '[1,2,3,4,5,6,7,8,9,10]'], ['push', elsewhere], ['workflow_dispatch', elsewhere]]) {
    assert.deepEqual(planUiSmoke(eventName, ['apps/core-web/e2e/a.spec.ts']), {
      ui_smoke_mode: 'full',
      ui_smoke_shards: shards,
      ui_smoke_changed_specs: '',
    })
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
    { ui_smoke_mode: 'pr', ui_smoke_shards: '[1,2]', ui_smoke_changed_specs: 'e2e/a.spec.ts e2e/nested/b.spec.ts' },
  )
  assert.equal(planUiSmoke('pull_request', ['README.md']).ui_smoke_changed_specs, '')
})

test('UI smoke adds PR shards for heavy changed specs, up to 6', () => {
  const spec = (name) => `apps/core-web/e2e/${name}.spec.ts`
  const weights = { 'e2e/light.spec.ts': 50, 'e2e/heavy.spec.ts': 900, 'e2e/huge.spec.ts': 5000 }
  // 520 s base + 50 s -> 2 shards (the minimum)
  assert.equal(planUiSmoke('pull_request', [spec('light')], weights).ui_smoke_shards, '[1,2]')
  // 520 + 900 = 1420 s -> 3 shards of at most 600 s
  assert.equal(planUiSmoke('pull_request', [spec('heavy')], weights).ui_smoke_shards, '[1,2,3]')
  // capped at 6 shards
  assert.equal(planUiSmoke('pull_request', [spec('huge')], weights).ui_smoke_shards, '[1,2,3,4,5,6]')
  // a spec without a weight counts with the 15 s default
  assert.equal(planUiSmoke('pull_request', [spec('new')], {}).ui_smoke_shards, '[1,2]')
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
    assert.ok(lines.includes('ui_smoke_shards=[1,2]'))
    assert.ok(lines.includes('ui_smoke_changed_specs=e2e/a.spec.ts'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
