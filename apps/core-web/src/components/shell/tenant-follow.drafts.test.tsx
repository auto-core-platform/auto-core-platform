import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { TenantContextMismatchDialog } from './TenantContextMismatchDialog'
import { reportTenantMoved } from '@/api/tenant-write-context'
import { EMPTY_PART_REQUEST_FORM } from '@/features/mechanic-task-detail/constants'
import { RequestPartDialog } from '@/features/mechanic-task-detail/components/RequestPartDialog'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { hasUnsavedInput } from '@/lib/unsaved-input'
import { StockTransferCreateDialog } from '@/pages/stock-transfers/StockTransferCreateDialog'

vi.mock('@/api/mechanic', () => ({ useMechanicPartSuggestions: () => ({ data: [], isSuccess: true }) }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth-session')>()),
  useAuthSession: () => ({ data: { activeSiteId: 'site-b' } }),
}))
vi.mock('@/api/inventory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/inventory')>()),
  useInventory: () => ({
    data: { data: [{ id: 'item-1', sku: 'AF-1', name: 'Luftfilter', quantity_available: 3 }] },
    isFetching: false,
  }),
  useInventoryStockAtSite: () => ({ data: undefined }),
}))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-a' }, { id: 'site-b' }] }),
  useSiteDirectory: () => ({ data: [{ id: 'site-a', name: 'A' }, { id: 'site-b', name: 'B' }] }),
}))

afterEach(() => vi.restoreAllMocks())

function PartRequest() {
  const [form, setForm] = useState(EMPTY_PART_REQUEST_FORM)
  return (
    <RequestPartDialog
      open
      taskId="task-1"
      partForm={form}
      partFormErrors={{}}
      pending={false}
      onOpenChange={vi.fn()}
      onFormChange={(updates) => setForm((previous) => ({ ...previous, ...updates }))}
      onSubmit={vi.fn()}
    />
  )
}

const drafts = [
  {
    name: 'a typed part request of a mechanic',
    dialog: <PartRequest />,
    enter: async () => {
      fireEvent.input(await screen.findByRole('combobox'), { target: { value: 'Bremsbelag vorne' } })
    },
  },
  {
    name: 'a part picked for a new stock transfer',
    dialog: <StockTransferCreateDialog open onOpenChange={vi.fn()} onCreate={vi.fn()} />,
    enter: async () => {
      fireEvent.change(document.getElementById('transfer-part-search')!, { target: { value: 'Luft' } })
      fireEvent.click(await screen.findByRole('option', { name: /Luftfilter/ }))
    },
  },
]

describe('tenant switch with a draft in a dialog (AUT-3221)', () => {
  it.each(drafts)('WHEN $name exists and the tenant moved THEN a notice comes first and nothing is reset', async ({ dialog, enter }) => {
    for (const namespace of ['nav', 'workshop', 'inventory', 'common'] as const) await ensureNamespaceLoaded(namespace)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const clear = vi.spyOn(queryClient, 'clear')
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        {dialog}
        <TenantContextMismatchDialog
          shownTenant={{ id: 'tenant-b', name: 'Autohaus B' }}
          shownSiteId="site-b"
          memberships={[]}
          restoreShownTenant={vi.fn()}
        />
      </QueryClientProvider>,
    )
    await enter()

    act(() => reportTenantMoved('tenant-a'))

    expect(await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
    unmount()
    expect(hasUnsavedInput()).toBe(false)
  })
})
