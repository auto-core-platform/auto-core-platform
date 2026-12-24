import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchJsonWithAuth } from '@/api/api-error'
import type { CustomerPrivacyRecord } from '@/features/actions/customer-privacy-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ConsentGrantDialog } from '../consent-grant-dialog'
import { useCustomerPrivacyHandlers } from '../privacy/use-customer-privacy-handlers'
import deCustomers from '../../../../../../locales/de/customers.json'

const remind = vi.fn()
vi.mock('./use-block-reminder', () => ({ useBlockReminder: () => remind }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))
vi.mock('@/api/customer-privacy-declarations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/customer-privacy-declarations')>()),
  usePrivacyCommand: () => ({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }),
}))

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('advertising block reminder after a new consent (AUT-4333)', () => {
  afterEach(() => {
    cleanup()
    remind.mockReset()
    vi.mocked(fetchJsonWithAuth).mockReset()
  })

  it('WHEN consents are saved in the grant dialog THEN the panel is told', async () => {
    await ensureNamespaceLoaded('customers')
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (url) =>
      String(url).includes('/consent-texts')
        ? { templateVersionId: 'tv-1', textVersion: '1', texts: [{ purpose: 'NEWSLETTER', channel: 'EMAIL', text: 'Ja' }] }
        : { revision: 2, recorded: 1 },
    )
    const preferences = { customer_id: 'c1', controller_legal_entity_id: 'le-1', revision: 1, preferences: [] }
    render(
      <ConsentGrantDialog
        open
        onOpenChange={vi.fn()}
        customerId='c1'
        contact={{ email: 'a@example.com', phone: null }}
        preferences={preferences as never}
        onGranted={remind}
      />,
      { wrapper },
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Newsletter · E-Mail' }))
    fireEvent.click(screen.getByRole('button', { name: deCustomers.consent.confirmGrant }))
    await waitFor(() => expect(remind).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['with a ticked box', ['NEWSLETTER:EMAIL'], 1],
    ['without a ticked box', [], 0],
  ])('WHEN a paper signature %s is saved THEN the reminder runs %s times', async (_label, granted, calls) => {
    const record = { customerId: 'c1', state: { controllerLegalEntityId: 'le-1', requests: [] } } as unknown as CustomerPrivacyRecord
    const { result } = renderHook(() => useCustomerPrivacyHandlers(record), { wrapper })
    const body = new FormData()
    for (const key of granted) body.append('granted', key)
    await result.current.savePaper(body)
    expect(remind).toHaveBeenCalledTimes(calls)
  })
})
