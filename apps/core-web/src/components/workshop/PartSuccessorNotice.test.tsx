import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { workshopKeys } from '@/api/workshop'
import { toast } from 'sonner'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { SuccessorPalette } from '@/features/workshop/SuccessorPalette'
import { PickLineSuccessor } from '@/features/workshop/components/PickLineSuccessor'
import type { WorkshopOrder } from '@/api/types'
import { PartSuccessorNotice } from './PartSuccessorNotice'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const role = vi.hoisted(() => ({ current: 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as 'SALES') }))

const fetchMock = fetchWithAuth as unknown as ReturnType<typeof vi.fn>

const successor = {
  id: 'b',
  catalogItemId: 'b',
  supplierPartNumber: '06J-115-561-B',
  oemNumber: null,
  description: 'Ölfilter',
  brand: null,
  quantityOnHand: 25,
  binLocation: 'A-01',
  costPrice: null,
  retailPrice: 14,
}

const order = {
  id: 'order-1',
  tasks: [
    {
      id: 'task-1',
      lineItemsVersion: 4,
      lineItems: [
        { id: 'line-1', type: 'PART', catalogItemId: 'c', itemNo: '06J-115-403-C', description: 'Ölfilter', qty: 1, unitPrice: 12, partExecutionStatus: 'PENDING_PICK' },
      ],
    },
  ],
} as unknown as WorkshopOrder

const json = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body })

function answer(save: () => unknown = () => json(order)) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/part-successors')) return json({ data: [{ catalogItemId: 'c', successor }] })
    if (init?.method === 'PATCH') return save()
    return json(order)
  })
}

function renderWithOrder(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(workshopKeys.order('order-1'), order)
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

const notice = (replaceable = true) => (
  <PartSuccessorNotice orderId="order-1" lineId="line-1" catalogItemId="c" replaceable={replaceable} lineName="Ölfilter" />
)

const button = () => screen.findByRole('button', { name: 'Ölfilter: durch Nachfolger ersetzen' })

describe('PartSuccessorNotice (AUT-4058)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    role.current = 'SALES'
    answer()
  })
  afterEach(cleanup)

  it('WHEN the part is superseded THEN the line names the successor with stock and bin', async () => {
    renderWithOrder(notice())
    expect((await screen.findByTestId('part-successor-line-1')).textContent).toBe(
      'Ersetzt durch 06J-115-561-B · Bestand 25 · Fach A-01Durch Nachfolger ersetzen',
    )
  })

  it('WHEN "Durch Nachfolger ersetzen" is clicked THEN the successor takes the line in one save', async () => {
    renderWithOrder(notice())
    fireEvent.click(await button())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Nachfolger 06J-115-561-B übernommen'))
    const [url, init] = fetchMock.mock.calls.find(([, options]) => options?.method === 'PATCH')!
    expect(url).toContain('/orders/order-1/tasks/task-1/line-items')
    const body = JSON.parse(init.body as string)
    expect(body.expectedLineItemsVersion).toBe(4)
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ catalogItemId: 'b', itemNo: '06J-115-561-B', qty: 1, priceSource: 'COMMON_PRICE' })
    expect(body.items[0].id).toBeUndefined()
  })

  it('WHEN the save is refused THEN the reason is shown', async () => {
    answer(() => json({ message: 'Auftrag ist abgerechnet' }, false, 409))
    renderWithOrder(notice())
    fireEvent.click(await button())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('WHEN the line cannot be swapped THEN the successor is named without the button', async () => {
    renderWithOrder(notice(false))
    await screen.findByText(/Ersetzt durch 06J-115-561-B/)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('WHEN nothing on the order is superseded THEN the line stays as it was', async () => {
    fetchMock.mockResolvedValue(json({ data: [] }))
    const view = renderWithOrder(notice())
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(view.container.textContent).toBe('')
  })

  it('WHEN the role may not pick THEN nothing is asked for or shown', () => {
    role.current = 'TECH'
    renderWithOrder(notice())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/Ersetzt durch/)).toBeNull()
  })

  it('WHEN the pick drawer shows the line THEN it names the successor and offers the step', async () => {
    renderWithOrder(<PickLineSuccessor order={order} lineId="line-1" ordered={0} />)
    expect((await screen.findByTestId('part-successor-line-1')).textContent).toBe(
      'Ersetzt durch 06J-115-561-B · Bestand 25 · Fach A-01Durch Nachfolger ersetzen',
    )
  })

  it('WHEN the line belongs to a package THEN the successor is named without the button', async () => {
    const lineItems = [{ ...order.tasks![0].lineItems![0], priceSource: 'PACKAGE', packageVersionId: 'v1', packageGroupId: 'g1' }]
    const packaged = { ...order, tasks: [{ ...order.tasks![0], lineItems }] } as WorkshopOrder
    renderWithOrder(<PickLineSuccessor order={packaged} lineId="line-1" ordered={0} />)
    await screen.findByText(/Ersetzt durch 06J-115-561-B/)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('WHEN a quantity of the line is on order THEN the pick drawer offers no replacement', async () => {
    renderWithOrder(<PickLineSuccessor order={order} lineId="line-1" ordered={1} />)
    await screen.findByText(/Ersetzt durch/)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('WHEN the order has a superseded line THEN Cmd+K offers the replacement', async () => {
    const view = renderWithOrder(<SuccessorPalette order={order} enabled paletteKey="successor-test" />)
    await waitFor(() => expect(getSelectionPaletteSections().map((section) => section.heading)).toContain('Nachfolger'))
    view.unmount()
    expect(getSelectionPaletteSections().map((section) => section.heading)).not.toContain('Nachfolger')
  })
})
