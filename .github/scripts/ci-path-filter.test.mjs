import assert from 'node:assert/strict'
import test from 'node:test'
import { ALL_TRUE_OUTPUTS, classifyChangedPaths, runCiPathFilterCli } from './ci-path-filter.mjs'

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
