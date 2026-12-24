// @vitest-environment node
import { readFileSync } from 'node:fs'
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
