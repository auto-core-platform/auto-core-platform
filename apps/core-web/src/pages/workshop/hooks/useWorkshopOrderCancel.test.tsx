import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop'
import { STAYS_ISSUED } from '../components/staged-return-bins'
import { useWorkshopOrderCancel } from './useWorkshopOrderCancel'

const api = vi.hoisted(() => ({
  issuedParts: [] as unknown[],
  previewStatus: 200,
  refusal: null as { code: string; message: string } | null,
  onOrder: [] as unknown[],
  wish: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/client', () => ({ API_BASE_URL: '', fetchWithAuth: vi.fn() }))
vi.mock('@/api/part-cancellations', () => ({
  useOnOrderParts: () => ({ data: api.onOrder }),
  useSendCancellationWish: () => ({ mutateAsync: api.wish }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})

const BINS = [
  { id: 'bin-a1', code: 'A-01', name: 'Regal A', type: 'bin', is_active: true },
  { id: 'bin-b2', code: 'B-02', name: 'Regal B', type: 'bin', is_active: true },
]
const part = (reservationId: string, quantity: number, bin: (typeof BINS)[number] | null = BINS[0]) => ({
  reservationId,
  lineItemId: 'line-1',
  itemNo: 'BP-1',
  description: 'Zündkerze',
  quantity,
  unit: 'pcs',
  originLocation: null,
  defaultLocation: bin,
  resolvedLocation: bin,
  resolutionSource: bin ? 'default' : 'none',
})
const issued = (quantity: number) => ({ ...part('res-1', quantity), issueSource: 'LEDGER' })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const sentTo = (path: string) => vi.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).endsWith(path))
const cancelBodies = () => sentTo('/cancel').map(([, init]) => JSON.parse(String(init?.body)))

/** The dialog of an order whose list row does not know of staged parts, open and with a reason. */
async function openDialog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useWorkshopOrderCancel('wo-1'), { wrapper })
  act(() => result.current.request())
  await waitFor(() => expect(result.current.bins).toHaveLength(BINS.length))
  act(() => result.current.reason.onReasonChange('CUSTOMER_CANCELLED'))
  return { result, queryClient }
}

describe('useWorkshopOrderCancel with issued parts (AUT-4826)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(api, { issuedParts: [issued(2)], previewStatus: 200, refusal: null, onOrder: [] })
    api.wish.mockResolvedValue({})
    vi.mocked(fetchWithAuth).mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/cancel-preview')) return json({ stagedParts: [], issuedParts: api.issuedParts }, api.previewStatus)
      if (url.endsWith('/inventory/locations')) return json(BINS)
      if (url.endsWith('/cancel')) return api.refusal ? json(api.refusal, 409) : json({ id: 'wo-1', status: 'CANCELLED', tasks: [] })
      return json({})
    })
  })

  it('sends a bin or "stays issued" for every issued part and refreshes the pick list', async () => {
    api.issuedParts = [issued(2), { ...part('res-2', 1.5, null), issueSource: 'BEFORE_CUTOVER' }]
    const { result, queryClient } = await openDialog()
    queryClient.setQueryData(workshopKeys.pickList(), [])
    queryClient.setQueryData(workshopKeys.partRequests(), [])
    expect(result.current.issued.selectedLocations).toEqual({ 'res-1': 'bin-a1' })

    act(() => result.current.issued.onReturnLocationChange('res-1', 'bin-b2'))
    act(() => result.current.issued.onReturnLocationChange('res-2', STAYS_ISSUED))
    await act(() => result.current.confirm())

    expect(cancelBodies()).toEqual([
      {
        reason: 'CUSTOMER_CANCELLED',
        issuedReturns: [
          { reservationId: 'res-1', quantity: 2, locationId: 'bin-b2' },
          { reservationId: 'res-2', quantity: 1.5, staysIssued: true },
        ],
      },
    ])
    expect(result.current.open).toBe(false)
    expect(queryClient.getQueryState(workshopKeys.pickList())?.isInvalidated).toBe(true)
    expect(queryClient.getQueryState(workshopKeys.partRequests())?.isInvalidated).toBe(true)
  })

  it('never lets a part issued here stay issued', async () => {
    const { result } = await openDialog()
    act(() => result.current.issued.onReturnLocationChange('res-1', STAYS_ISSUED))

    expect(result.current.issued.selectedLocations).toEqual({ 'res-1': 'bin-a1' })
  })

  it('shows the refusal of the server and loads the issued parts again', async () => {
    const { result } = await openDialog()
    api.refusal = { code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED', message: 'Parts were issued.' }
    api.issuedParts = [issued(3)]
    await act(() => result.current.confirm())

    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Es sind Teile entnommen.'))
    expect(result.current.open).toBe(true)
    await waitFor(() => expect(result.current.issued.parts[0].quantity).toBe(3))
  })

  describe('with parts on order', () => {
    beforeEach(() => {
      api.onOrder = [{ purchaseOrderItemId: 'item-1', state: 'ORDERED' }]
    })

    it('sends the wish and then the cancellation while the issued parts are the shown ones', async () => {
      const { result } = await openDialog()
      await act(() => result.current.confirm())

      expect(api.wish).toHaveBeenCalledWith({ purchaseOrderItemIds: ['item-1'], wish: 'CANCEL' })
      expect(cancelBodies()).toHaveLength(1)
    })

    it('sends neither when the issued quantity changed meanwhile, and shows the new one', async () => {
      const { result } = await openDialog()
      api.issuedParts = [issued(3)]
      await act(() => result.current.confirm())

      expect(api.wish).not.toHaveBeenCalled()
      expect(cancelBodies()).toEqual([])
      expect(toast.error).toHaveBeenCalledWith('Entnommene Teile haben sich geändert. Bitte prüfen.')
      expect(result.current.open).toBe(true)
      await waitFor(() => expect(result.current.issued.parts[0].quantity).toBe(3))
    })

    it('sends neither when the issued parts cannot be read again', async () => {
      const { result } = await openDialog()
      api.previewStatus = 500
      await act(() => result.current.confirm())

      expect(api.wish).not.toHaveBeenCalled()
      expect(cancelBodies()).toEqual([])
      expect(toast.error).toHaveBeenCalledWith('Stornieren fehlgeschlagen')
    })
  })
})
