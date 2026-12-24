import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { DashboardWidgetsProvider, useDashboardWidgets } from './DashboardWidgetsProvider'
import { useResetWidgets } from './use-reset-widgets'

vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

const access = accessForRole('SALES')

const json = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } }) as unknown as Response

function Probe() {
  const { widgets, addWidget } = useDashboardWidgets()
  const reset = useResetWidgets(access)
  return (
    <div>
      <span>{`${widgets.length} widgets`}</span>
      <button type="button" onClick={() => addWidget({ name: 'Neu', sourceKey: 'vendors', sourceLabel: 'Lieferanten', href: '/vendors', displayType: 'list' })}>
        add
      </button>
      <button type="button" onClick={() => void reset()}>
        reset
      </button>
    </div>
  )
}

afterEach(() => cleanup())

describe('reset to the role templates', () => {
  it('WHEN a parts clerk resets after a change that is still being saved THEN the parts widgets come back (AUT-2861)', async () => {
    const replaced: Array<{ widgets: Array<{ name: string }> }> = []
    vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/replace')) {
        replaced.push(JSON.parse(String(init?.body)))
        return json(undefined)
      }
      // The add stays in flight, so the list is not read again before the reset.
      if (init?.method === 'POST') return new Promise<Response>(() => undefined)
      return json({ data: [], defaultsOffered: true, employeeRole: 'PARTS_CLERK' })
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DashboardWidgetsProvider userKey="user-1" tenantId="tenant-a">
          <Probe />
        </DashboardWidgetsProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await screen.findByText('0 widgets')
    fireEvent.click(screen.getByText('add'))
    await screen.findByText('1 widgets')

    fireEvent.click(screen.getByText('reset'))

    await waitFor(() => expect(replaced).toHaveLength(1))
    expect(replaced[0].widgets.map((widget) => widget.name)).toEqual(['partsShortages', 'purchaseOrdersOverdue', 'pickingToday', 'stockTransfersOpen'])
  })
})
