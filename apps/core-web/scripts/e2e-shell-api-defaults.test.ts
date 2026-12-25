// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import type { ViteDevServer } from 'vite'
import { describe, expect, it, vi } from 'vitest'
import { E2E_SHELL_API_DEFAULTS, e2eShellApiDefaultsPlugin } from '../vite-plugins/e2e-shell-api-defaults'

type Handler = (req: { method: string; url: string }, res: { setHeader: () => void; end: (body: string) => void }, next: () => void) => void

/** Sends one request through the plugin; null means that it went on to the API proxy. */
function answer(method: string, url: string, server: 'configureServer' | 'configurePreviewServer' = 'configurePreviewServer'): unknown {
  const handlers: Handler[] = []
  const hook = e2eShellApiDefaultsPlugin(true)[server] as unknown as (server: unknown) => void
  hook({ middlewares: { use: (handler: Handler) => handlers.push(handler) } } as unknown as ViteDevServer)
  let body: unknown = null
  handlers[0]({ method, url }, { setHeader: vi.fn(), end: (text) => (body = JSON.parse(text)) }, vi.fn())
  return body
}

const DOMAIN_FILES = new URL('../vite-plugins/e2e-shell-api-defaults/', import.meta.url)

/** The entry paths of every file in vite-plugins/e2e-shell-api-defaults/. */
const domains = await Promise.all(
  readdirSync(DOMAIN_FILES).map(async (file) => {
    // Without the hint Vite caches the list of files, and a new domain fails as "Unknown variable dynamic import".
    const exported = await import(/* @vite-ignore */ new URL(file, DOMAIN_FILES).href)
    return { file, paths: Object.values<object>(exported).flatMap((defaults) => Object.keys(defaults)) }
  }),
)

/** True when one request path can match both entries. */
function overlap(a: string, b: string): boolean {
  const [left, right] = [a.split('/'), b.split('/')]
  return left.length === right.length && left.every((part, i) => part === right[i] || part === ':id' || right[i] === ':id')
}

type Schema = { $ref?: string; type?: string; required?: string[] }
type Contract = {
  paths: Record<string, { get?: { responses: Record<string, { content?: Record<string, { schema: Schema }> }> } }>
  components: { schemas: Record<string, Schema> }
}

describe('e2e shell API defaults', () => {
  it('answers the site list and the saved views with an empty list, also with a query', () => {
    expect(answer('GET', '/api/me/sites')).toEqual([])
    expect(answer('GET', '/api/saved-views')).toEqual({ data: [] })
    expect(answer('GET', '/api/saved-views?listPath=%2Fcustomers')).toEqual({ data: [] })
  })

  it('answers the payment hint with nobody overdue, for a list and for one customer', () => {
    expect(answer('GET', '/api/finance/legacy-open-items/overdue-flags?customerIds=c1,c2')).toEqual({ customers: [] })
    expect(answer('GET', '/api/finance/legacy-open-items/customers/c1/overdue-flag')).toMatchObject({ has_overdue: false })
    expect(answer('GET', '/api/finance/legacy-open-items/customers/c1/summary')).toBeNull()
  })

  it('answers on the dev server too', () => {
    expect(answer('GET', '/api/me/sites', 'configureServer')).toEqual([])
    expect(answer('GET', '/api/customers', 'configureServer')).toBeNull()
  })

  it('leaves writes and neighbouring paths to the specs', () => {
    expect(answer('POST', '/api/saved-views')).toBeNull()
    expect(answer('GET', '/api/saved-views/import-status')).toBeNull()
    expect(answer('GET', '/api/me/site-setup')).toBeNull()
    expect(answer('POST', '/api/auth/scope-context')).toBeNull()
  })

  it('answers a path with an id, but not a neighbouring one', () => {
    expect(answer('GET', '/api/vehicle-stock/v1/photos?size=thumb')).toEqual([])
    expect(answer('GET', '/api/vehicle-stock//photos')).toBeNull()
    expect(answer('GET', '/api/vehicle-stock/v1/x/photos')).toBeNull()
    expect(answer('GET', '/api/vehicle-stock/v1/photos/p1')).toBeNull()
    expect(answer('POST', '/api/vehicle-stock/v1/photos')).toBeNull()
  })

  it('uses every domain file, and no request matches two entries', () => {
    const paths = domains.flatMap((domain) => domain.paths)
    expect(paths.flatMap((a, i) => paths.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a} and ${b}`))).toEqual([])
    expect(paths.toSorted()).toEqual(Object.keys(E2E_SHELL_API_DEFAULTS).toSorted())
  })

  it.each(domains)('$file is sorted by path and names every id :id', ({ paths }) => {
    expect(paths).toEqual(paths.toSorted())
    expect(paths.filter((path) => !/^(\/(:id|[^/:{}]+))+$/.test(path))).toEqual([])
  })

  it.each(['/api/me/sites', '/api/saved-views', '/api/finance/legacy-open-items/overdue-flags'])('%s has the shape of the API contract', (path) => {
    const contract = JSON.parse(
      readFileSync(new URL('../../core-api/openapi/openapi.json', import.meta.url), 'utf8'),
    ) as Contract
    const response = contract.paths[path].get!.responses['200'].content!['application/json'].schema
    const schema = response.$ref ? contract.components.schemas[response.$ref.split('/').at(-1)!] : response
    const body = E2E_SHELL_API_DEFAULTS[path]
    expect(Array.isArray(body) ? 'array' : typeof body).toBe(schema.type)
    expect(Object.keys(body as object)).toEqual(schema.required ?? [])
  })
})
