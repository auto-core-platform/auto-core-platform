import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { accessForRole } from '@/access/test-access'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'
import { useRoleDefaultWidgets } from './use-role-default-widgets'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

const EXISTING = {
  id: 'w1',
  name: 'Mein Widget',
  sourceKey: 'customers',
  sourceLabel: 'Kunden',
  href: '/customers',
  displayType: 'list',
  createdAt: '2026-11-01T10:00:00.000Z',
}

const res = (body: unknown, status = 200) =>
  ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body ?? ''), headers: { get: () => null } }) as unknown as Response

/** Server whose list answers can be held back, so the screen state while the offer is recorded can be read. */
function installServer({ widgets, offered, defaultsStatus = 200 }: { widgets: unknown[]; offered: boolean; defaultsStatus?: number }) {
  const calls: string[] = []
  let releaseList: (() => void) | null = null
  let holdNextList = false
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url.endsWith('/defaults')) return res(defaultsStatus === 200 ? { created: 0 } : { statusCode: defaultsStatus }, defaultsStatus)
    if (holdNextList) {
      holdNextList = false
      await new Promise<void>((resolve) => (releaseList = resolve))
    }
    return res({ data: widgets, defaultsOffered: offered })
  })
  return {
    calls,
    holdNextList: () => (holdNextList = true),
    release: () => releaseList?.(),
  }
}

function Screen() {
  const { widgets, addWidget, storageKey, isLoading, isError, defaultsOffered, offerDefaults } = useDashboardWidgets()
  useRoleDefaultWidgets({ access: accessForRole('SALES'), widgets, isLoading, isError, storageKey, addWidget, defaultsOffered, offerDefaults })
  return isLoading ? <p>loading</p> : widgets.length === 0 ? <p>empty</p> : <ul>{widgets.map((w) => <li key={w.id}>{w.name}</li>)}</ul>
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DashboardWidgetsProvider userKey="user-1" tenantId="tenant-a">
        <Screen />
      </DashboardWidgetsProvider>
    </QueryClientProvider>,
  )
}

describe('role default widgets with the server (AUT-2339)', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it('WHEN the offer is recorded for a user who already has widgets THEN the widgets stay on screen, also while the refetch is pending', async () => {
    const server = installServer({ widgets: [EXISTING], offered: false })
    renderScreen()
    await screen.findByText('Mein Widget')
    server.holdNextList()
    await waitFor(() => expect(server.calls.some((call) => call.endsWith('/defaults'))).toBe(true))
    expect(screen.queryByText('empty')).toBeNull()
    expect(screen.getByText('Mein Widget')).toBeTruthy()
    server.release()
    await waitFor(() => expect(screen.getByText('Mein Widget')).toBeTruthy())
  })

  it('WHEN the offer cannot be recorded (403, read-only session) THEN the list is restored, the browser is told and a later visit sends nothing', async () => {
    const server = installServer({ widgets: [EXISTING], offered: false, defaultsStatus: 403 })
    const first = renderScreen()
    await waitFor(() => expect(window.localStorage.getItem('acp:dashboard-widgets:user-1:defaults-rejected')).toBe('1'))
    expect(screen.getByText('Mein Widget')).toBeTruthy()
    first.unmount()

    server.calls.length = 0
    renderScreen()
    await screen.findByText('Mein Widget')
    expect(server.calls.filter((call) => call.endsWith('/defaults'))).toEqual([])
  })
})
