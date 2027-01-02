import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import type { TenantRole } from '@/api/tenant-roles'

export const role = (overrides: Partial<TenantRole> & { id: string; name: string }): TenantRole => ({
  permissionIds: [],
  systemKey: null,
  version: 1,
  isActive: true,
  memberCount: 0,
  templateKey: null,
  newTemplatePermissionIds: [],
  ...overrides,
})

export const httpError = (status: number, code: string) =>
  Object.assign(new Error(code), { status, data: { code } })

export function renderWithClient(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  )
}

export type Call = { path: string; method: string; body: unknown }

/** Answers `fetchJsonWithAuth` from a route table and records the writes. */
export function fakeApi(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = []
  const fetch = async (path: string, _fallback: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const url = path.split('?')[0]
    calls.push({ path: url, method, body })
    const answer = routes[`${method} ${url}`]
    if (!answer) throw new Error(`Unmocked ${method} ${url}`)
    return answer(body)
  }
  const writes = () => calls.filter((call) => call.method !== 'GET' && !call.path.endsWith('/preview'))
  return { fetch, calls, writes }
}
