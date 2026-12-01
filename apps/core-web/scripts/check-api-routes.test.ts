import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkApiRoutes } from './check-api-routes'

function createFixtureProject(options: {
  files: Record<string, string>
  paths: Record<string, Record<string, unknown>>
  allowlist?: Array<{ method: string; path: string; reason: string }>
}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api-routes-check-'))
  const srcDir = path.join(root, 'src')
  fs.mkdirSync(srcDir, { recursive: true })

  for (const [relPath, content] of Object.entries(options.files)) {
    const absPath = path.join(srcDir, relPath)
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, content, 'utf8')
  }

  const openApiPath = path.join(root, 'openapi.json')
  fs.writeFileSync(
    openApiPath,
    JSON.stringify({ openapi: '3.0.0', paths: options.paths }),
    'utf8',
  )

  const allowlistPath = path.join(root, 'api-routes.allowlist.json')
  fs.writeFileSync(
    allowlistPath,
    JSON.stringify({ entries: options.allowlist ?? [] }),
    'utf8',
  )

  return { root, srcDir, openApiPath, allowlistPath }
}

describe('check-api-routes', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes for literal path, template with param, base constant, and method from init', () => {
    const fixture = createFixtureProject({
      files: {
        'api/items.ts': `
          const ITEMS_BASE = '/api/items'
          declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>
          declare function fetchJsonWithAuth<T>(input: string, msg: string, init?: RequestInit): Promise<T>
          declare function resolveApiUrl(input: string): string

          export async function run(id: string) {
            await fetchWithAuth('/api/health')
            await fetchWithAuth(\`\${ITEMS_BASE}/\${id}?include=meta\`)
            await fetchWithAuth(ITEMS_BASE, { method: 'POST' })
            await fetchJsonWithAuth(\`/api/items/\${id}\`, 'failed', { method: 'DELETE' })
            resolveApiUrl(\`/api/public/estimate/\${encodeURIComponent(id)}\`)
            await fetch('https://storage.googleapis.com/upload')
            await fetch('/version.json')
          }
        `,
      },
      paths: {
        '/api/health': { get: {} },
        '/api/items': { post: {} },
        '/api/items/{id}': { get: {}, delete: {} },
        '/api/public/estimate/{token}': { get: {} },
      },
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toEqual([])
    expect(result.checkedCalls).toBe(5)
    expect(result.allowlistedCalls).toBe(0)
  })

  it('fails on unknown route with file and line', () => {
    const fixture = createFixtureProject({
      files: {
        'api/invoices.ts': [
          'declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>',
          'export function applyDiscount(id: string) {',
          '  return fetchWithAuth(`/api/invoices/${id}/discounts`, { method: "PATCH" })',
          '}',
        ].join('\n'),
      },
      paths: {
        '/api/invoices/{id}/issue': { patch: {} },
      },
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toHaveLength(1)
    expect(result.violations[0]).toMatchObject({
      kind: 'unknown-route',
      line: 3,
      method: 'PATCH',
      path: '/api/invoices/{param}/discounts',
    })
    expect(result.violations[0]?.file).toContain('api/invoices.ts')
  })

  it('fails on unknown method for an existing route', () => {
    const fixture = createFixtureProject({
      files: {
        'api/items.ts': [
          'declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>',
          'export function remove(id: string) {',
          '  return fetchWithAuth(`/api/items/${id}`, { method: "DELETE" })',
          '}',
        ].join('\n'),
      },
      paths: {
        '/api/items/{id}': { get: {}, patch: {} },
      },
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toHaveLength(1)
    expect(result.violations[0]).toMatchObject({
      kind: 'unknown-method',
      line: 3,
      method: 'DELETE',
      path: '/api/items/{param}',
    })
  })

  it('passes when an unknown route is allowlisted with a reason', () => {
    const fixture = createFixtureProject({
      files: {
        'api/invoices.ts': `
          declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>
          export function applyDiscount(id: string) {
            return fetchWithAuth(\`/api/invoices/\${id}/discounts\`, { method: 'PATCH' })
          }
        `,
      },
      paths: {
        '/api/invoices/{id}/issue': { patch: {} },
      },
      allowlist: [
        {
          method: 'PATCH',
          path: '/api/invoices/{id}/discounts',
          reason: 'AUT-823: backend route not implemented yet',
        },
      ],
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toEqual([])
    expect(result.allowlistedCalls).toBe(1)
  })

  it('fails when an allowlisted route now exists in the OpenAPI spec (stale allowlist)', () => {
    const fixture = createFixtureProject({
      files: {
        'api/invoices.ts': `
          declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>
          export function applyDiscount(id: string) {
            return fetchWithAuth(\`/api/invoices/\${id}/discounts\`, { method: 'PATCH' })
          }
        `,
      },
      paths: {
        '/api/invoices/{id}/discounts': { patch: {} },
      },
      allowlist: [
        {
          method: 'PATCH',
          path: '/api/invoices/{id}/discounts',
          reason: 'AUT-823: backend route not implemented yet',
        },
      ],
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toHaveLength(1)
    expect(result.violations[0]).toMatchObject({
      kind: 'stale-allowlist',
      method: 'PATCH',
      path: '/api/invoices/{id}/discounts',
    })
  })

  it('expands typed string-literal unions in template segments', () => {
    const fixture = createFixtureProject({
      files: {
        'api/tyres.ts': `
          declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>
          export function act(id: string, action: 'check-in' | 'move') {
            return fetchWithAuth(\`/api/tyre-sets/\${id}/\${action}\`, { method: 'POST' })
          }
        `,
      },
      paths: {
        '/api/tyre-sets/{id}/check-in': { post: {} },
        '/api/tyre-sets/{id}/move': { post: {} },
      },
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toEqual([])
    expect(result.checkedCalls).toBe(2)
  })

  it('resolves HTTP method from conditional and helper-function init expressions', () => {
    const fixture = createFixtureProject({
      files: {
        'api/imports.ts': `
          declare function fetchWithAuth(input: string, init?: RequestInit): Promise<Response>
          function buildInit(hasBody: boolean): RequestInit {
            return { method: 'POST', body: hasBody ? '{}' : undefined }
          }
          export function run(id: string, hasBody: boolean) {
            return [
              fetchWithAuth(\`/api/imports/\${id}/apply\`, buildInit(hasBody)),
              fetchWithAuth(\`/api/imports/\${id}/send\`, hasBody ? { method: 'POST', body: '{}' } : { method: 'POST' }),
            ]
          }
        `,
      },
      paths: {
        '/api/imports/{id}/apply': { post: {} },
        '/api/imports/{id}/send': { post: {} },
      },
    })
    tempDirs.push(fixture.root)

    const result = checkApiRoutes({
      srcDir: fixture.srcDir,
      openApiPath: fixture.openApiPath,
      allowlistPath: fixture.allowlistPath,
    })

    expect(result.violations).toEqual([])
    expect(result.checkedCalls).toBe(2)
  })
})
