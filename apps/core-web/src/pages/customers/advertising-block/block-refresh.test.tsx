import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchJsonWithAuth } from '@/api/api-error'
import { useRecordCommunicationEvent } from '@/api/customer-consent'
import { getQueryKeysToInvalidateForEntity } from '@/features/realtime/dashboard-entity-map'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deCustomers from '../../../../../../locales/de/customers.json'
import { CustomerAdvertisingBlock } from './CustomerAdvertisingBlock'

const B = deCustomers.advertisingBlock

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))

const flag = (over: Record<string, unknown> = {}) => ({
  active: false,
  origin: null,
  set_at: null,
  set_by_name: null,
  removed_at: null,
  removed_by_name: null,
  removal_reason: null,
  consent_event_id: null,
  ...over,
})

/** What the server holds: the id of the consent it would accept as proof. */
let proof: string | null = null
let blockReads = 0

function setup() {
  // The app keeps data fresh for five minutes: only an invalidation reads it again.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  render(<CustomerAdvertisingBlock customerId='c1' />, { wrapper })
  const signatureEvent = () =>
    act(async () => {
      for (const queryKey of getQueryKeysToInvalidateForEntity({ type: 'SIGNATURE_REQUEST', entityId: 's1' })) {
        await client.invalidateQueries({ queryKey })
      }
    })
  return { wrapper, signatureEvent }
}

describe('advertising block stays current (AUT-4333)', () => {
  beforeEach(async () => {
    await ensureNamespaceLoaded('customers')
    proof = null
    blockReads = 0
    vi.mocked(fetchJsonWithAuth).mockImplementation(async (url) => {
      if (String(url).endsWith('/advertising-block')) {
        blockReads += 1
        return {
          customer_id: 'c1',
          mail_stop: flag(),
          privacy_objection: flag({ active: true, origin: 'IMPORT', consent_event_id: proof }),
        }
      }
      if (String(url).endsWith('/privacy-objection/remove')) throw new Error('consent no longer valid')
      return {}
    })
  })

  afterEach(() => {
    cleanup()
    vi.mocked(fetchJsonWithAuth).mockReset()
  })

  it('WHEN a signature event arrives THEN the card shows the new consent and the open dialog can use it', async () => {
    const { signatureEvent } = setup()
    fireEvent.click(await screen.findByRole('button', { name: B.privacy_objection.remove }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'signed on the tablet' } })
    expect(screen.getByText(B.missingConsent)).toBeTruthy()

    proof = 'consent-new'
    await signatureEvent()

    expect(await screen.findByText(B.newConsent)).toBeTruthy()
    expect(screen.queryByText(B.missingConsent)).toBeNull()
  })

  it('WHEN a consent is revoked THEN the card no longer shows a new consent', async () => {
    proof = 'consent-new'
    const { wrapper } = setup()
    expect(await screen.findByText(B.newConsent)).toBeTruthy()

    proof = null
    const { result } = renderHook(() => useRecordCommunicationEvent('c1'), { wrapper })
    await act(() => result.current.mutateAsync({ status: 'REVOKED' }))

    await waitFor(() => expect(screen.queryByText(B.newConsent)).toBeNull())
  })

  it('WHEN a removal is refused THEN the block state is read again', async () => {
    proof = 'consent-old'
    setup()
    fireEvent.click(await screen.findByRole('button', { name: B.privacy_objection.remove }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'asked' } })
    proof = null
    const readsBefore = blockReads
    const confirm = screen.getAllByRole('button', { name: B.privacy_objection.remove }).at(-1)!
    fireEvent.click(confirm)

    await waitFor(() => expect(blockReads).toBeGreaterThan(readsBefore))
    expect(await screen.findByText(B.missingConsent)).toBeTruthy()
  })
})
