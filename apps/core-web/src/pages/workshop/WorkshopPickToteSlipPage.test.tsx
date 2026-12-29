import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { formatDateTime } from '@/lib/format/display'
import { changeUiLanguage } from '@/lib/i18n'
import WorkshopPickToteSlipPage from './WorkshopPickToteSlipPage'

vi.mock('@/api/workshop')
vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useActionAccess: () => accessForRole('SALES') }
})

const order = {
  id: 'order-1',
  order_number: 'WO-2026-0003',
  vehicle: { plate: 'W-12345A' },
  tasks: [
    {
      id: 'task-1',
      title: 'Service',
      lineItems: [
        { id: 'l1', type: 'PART', catalogItemId: 'c', itemNo: 'P-1', description: 'Ölfilter', qty: 2, pickedQty: 2, stagedQty: 2 },
        { id: 'l3', type: 'PART', catalogItemId: 'c', itemNo: 'P-3', description: 'Motoröl', qty: 5, pickedQty: 4.5, stagedQty: 4.5, unit: 'l' },
        { id: 'l2', type: 'PART', catalogItemId: 'c', itemNo: 'P-2', description: 'Zündkerze', qty: 4, pickedQty: 0, stagedQty: 0 },
      ],
    },
  ],
}

function renderSlip(query = '?mechanic=Max&tote=ZZ-TOTE-W1') {
  render(
    <MemoryRouter initialEntries={[`/workshop/pick-list/order-1/tote-slip${query}`]}>
      <Routes>
        <Route path='/workshop/pick-list/:orderId/tote-slip' element={<WorkshopPickToteSlipPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('WorkshopPickToteSlipPage', () => {
  beforeEach(() => {
    vi.mocked(workshopApi.useWorkshopStagedBoxes).mockReturnValue({ data: undefined } as never)
  })
  afterEach(async () => {
    cleanup()
    vi.useRealTimers()
    await changeUiLanguage('de')
  })

  it('reads mechanic and box from the staged boxes when the order page opens the slip (AUT-4092)', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false, isError: false } as never)
    vi.mocked(workshopApi.useWorkshopStagedBoxes).mockReturnValue({
      data: { data: [{ orderId: 'order-1', toteCode: 'ZZ-TOTE-W2', toteName: 'Kiste 2', mechanicName: 'Mia', stagedByName: 'Tina Teile' }] },
    } as never)
    renderSlip('')
    expect(screen.getByText('Mia')).toBeInTheDocument()
    expect(screen.getByText('ZZ-TOTE-W2 - Kiste 2')).toBeInTheDocument()
    expect(screen.getByText('Tina Teile')).toBeInTheDocument()
  })

  it('hides a leading "N/A · " of a stored line text', () => {
    const legacy = {
      ...order,
      tasks: [{ ...order.tasks[0], lineItems: [{ id: 'l9', type: 'PART', catalogItemId: 'c', itemNo: 'P-9', description: 'N/A · Dichtung', qty: 1, pickedQty: 1, stagedQty: 1 }] }],
    }
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: legacy, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.getByText('Dichtung')).toBeInTheDocument()
    expect(screen.queryByText(/N\/A/)).not.toBeInTheDocument()
  })

  it('shows order, plate, mechanic, tote and only the staged parts', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.getByText('WO-2026-0003')).toBeInTheDocument()
    expect(screen.getByText('W-12345A')).toBeInTheDocument()
    expect(screen.getByText('Max')).toBeInTheDocument()
    expect(screen.getByText('ZZ-TOTE-W1')).toBeInTheDocument()
    expect(screen.getByText('Ölfilter')).toBeInTheDocument()
    expect(screen.getByText('4,5 von 5 l')).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Zündkerze' })).not.toBeInTheDocument()
  })

  it('lists only what is still in the box after parts were taken out (AUT-4092)', () => {
    const line = { type: 'PART', catalogItemId: 'c' }
    const issued = {
      ...order,
      tasks: [{
        ...order.tasks[0],
        lineItems: [
          { ...line, id: 'a', itemNo: 'P-A', description: 'Luftfilter', qty: 2, pickedQty: 2, stagedQty: 0, consumedQty: 2 },
          { ...line, id: 'b', itemNo: 'P-B', description: 'Bremsbelag', qty: 4, pickedQty: 4, stagedQty: 1, consumedQty: 3 },
        ],
      }],
    }
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: issued, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.queryByText('Luftfilter')).not.toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Bremsbelag/ })).toHaveTextContent(/P-BBremsbelag1 von 4/)
  })

  it('shows dashes without mechanic and tote, and the empty state without staged parts', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...order, tasks: [] }, isLoading: false, isError: false,
    } as never)
    renderSlip('')
    // vehicle, appointment, mechanic, tote and staged by
    expect(screen.getAllByText('–')).toHaveLength(5)
    expect(screen.getByText('Keine bereitgestellten Teile.')).toBeInTheDocument()
  })

  it('shows partial quantities as "1 von 3" and lists what is still open', () => {
    const partial = {
      ...order,
      tasks: [{ ...order.tasks[0], lineItems: [
        { id: 'l1', type: 'PART', catalogItemId: 'c', itemNo: 'P-1', description: 'Ölfilter', qty: 3, pickedQty: 1, stagedQty: 1 },
        { id: 'l2', type: 'PART', catalogItemId: 'c', itemNo: 'P-2', description: 'Zündkerze', qty: 4, pickedQty: 0, stagedQty: 0 },
      ] }],
    }
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: partial, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.getByRole('cell', { name: /^1 von 3/ })).toBeInTheDocument()
    expect(screen.getByText(/^Noch offen: 2.*Ölfilter, 4.*Zündkerze$/)).toBeInTheDocument()
  })

  it('shows no open line when everything is staged', () => {
    const complete = { ...order, tasks: [{ ...order.tasks[0], lineItems: [order.tasks[0].lineItems[0]] }] }
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: complete, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.queryByText(/Noch offen/)).not.toBeInTheDocument()
  })

  it('shows vehicle, appointment, who staged, the print time and a code to the order', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-10T09:30:00Z'))
    const scheduled = {
      ...order,
      vehicle: { plate: 'W-12345A', make: 'VW', model: 'Golf' },
      scheduled_start_at: '2026-03-12T07:00:00Z',
    }
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: scheduled, isLoading: false, isError: false } as never)
    renderSlip('?mechanic=Max&stagedBy=Lisa+Lager')
    expect(screen.getByText('VW Golf')).toBeInTheDocument()
    expect(screen.getByText(formatDateTime(scheduled.scheduled_start_at))).toBeInTheDocument()
    expect(screen.getByText('Lisa Lager')).toBeInTheDocument()
    expect(screen.getByText(formatDateTime(new Date()))).toBeInTheDocument()

    vi.setSystemTime(new Date('2026-03-10T10:45:00Z'))
    act(() => {
      window.dispatchEvent(new Event('beforeprint'))
    })
    expect(screen.getByText(formatDateTime(new Date()))).toBeInTheDocument()

    expect(screen.getByRole('img', { name: 'QR-Code zum Auftrag' })).toHaveAttribute(
      'data-qr-value',
      `${window.location.origin}/workshop/orders/order-1`,
    )
  })

  it.each([
    [12, 1],
    [15, 2],
  ])('puts %i positions on %i page(s), follow-up pages with the order number', (count, pageCount) => {
    const lineItems = Array.from({ length: count }, (_, index) => ({
      id: `l${index}`, type: 'PART', catalogItemId: 'c', itemNo: `P-${index}`, description: `Teil ${index}`, qty: 3, pickedQty: 1, stagedQty: 1,
    }))
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...order, tasks: [{ ...order.tasks[0], lineItems }] }, isLoading: false, isError: false,
    } as never)
    renderSlip()
    expect(screen.getAllByTestId('tote-slip-page')).toHaveLength(pageCount)
    expect(screen.getAllByText('WO-2026-0003')).toHaveLength(pageCount)
    expect(screen.queryAllByText('Seite 2 von 2')).toHaveLength(pageCount - 1)
  })

  // AUT-4100: a replaced part is cancelled, not missing.
  it('never lists a cancelled line as open and keeps it only while it is in the box', () => {
    const line = (id: string, description: string, pickedQty: number) => ({
      id, type: 'PART', catalogItemId: 'c', itemNo: id, description, qty: 3, pickedQty, stagedQty: pickedQty, partExecutionStatus: 'CANCELLED',
    })
    const lineItems = [line('A', 'Scheibe alt', 0), line('B', 'Belag alt', 1)]
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...order, tasks: [{ ...order.tasks[0], lineItems }] }, isLoading: false, isError: false,
    } as never)
    renderSlip()
    expect(screen.queryByText(/Scheibe alt/)).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Belag alt' })).toBeInTheDocument()
    expect(screen.queryByText(/Noch offen/)).not.toBeInTheDocument()
  })

  it.each([
    ['the first page', (index: number) => (index < 12 ? 0 : 1)],
    ['the second page', (index: number) => (index < 12 ? 1 : 0)],
  ])('does not claim an empty box when %s has no staged line', (_page, pickedQty) => {
    const lineItems = Array.from({ length: 15 }, (_, index) => ({
      id: `l${index}`, type: 'PART', catalogItemId: 'c', itemNo: `P-${index}`, description: `Teil ${index}`, qty: 3, pickedQty: pickedQty(index), stagedQty: pickedQty(index),
    }))
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...order, tasks: [{ ...order.tasks[0], lineItems }] }, isLoading: false, isError: false,
    } as never)
    renderSlip()
    expect(screen.getAllByTestId('tote-slip-page')).toHaveLength(2)
    expect(screen.queryByText('Keine bereitgestellten Teile.')).not.toBeInTheDocument()
  })

  it('shows the English labels', async () => {
    await changeUiLanguage('en')
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false, isError: false } as never)
    renderSlip()
    expect(screen.getByText('Staged by')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: /^2 of 2/ })).toBeInTheDocument()
    expect(screen.getByText(/^Still open: /)).toBeInTheDocument()
  })

  it('shows the not-found state on error', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: undefined, isLoading: false, isError: true } as never)
    renderSlip()
    expect(screen.getByText('Auftrag nicht gefunden.')).toBeInTheDocument()
  })
})
