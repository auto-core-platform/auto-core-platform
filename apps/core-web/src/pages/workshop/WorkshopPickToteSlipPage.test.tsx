import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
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
  afterEach(cleanup)

  it('reads mechanic and box from the staged boxes when the order page opens the slip (AUT-4092)', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: order, isLoading: false, isError: false } as never)
    vi.mocked(workshopApi.useWorkshopStagedBoxes).mockReturnValue({
      data: { data: [{ orderId: 'order-1', toteCode: 'ZZ-TOTE-W2', toteName: 'Kiste 2', mechanicName: 'Mia' }] },
    } as never)
    renderSlip('')
    expect(screen.getByText('Mia')).toBeInTheDocument()
    expect(screen.getByText('ZZ-TOTE-W2 - Kiste 2')).toBeInTheDocument()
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
    expect(screen.getByText('4,5 l')).toBeInTheDocument()
    expect(screen.queryByText('Zündkerze')).not.toBeInTheDocument()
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
    expect(screen.getByRole('row', { name: /Bremsbelag/ })).toHaveTextContent(/P-BBremsbelag1(?!\d)/)
  })

  it('shows dashes without mechanic and tote, and the empty state without staged parts', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: { ...order, tasks: [] }, isLoading: false, isError: false,
    } as never)
    renderSlip('')
    expect(screen.getAllByText('–')).toHaveLength(2)
    expect(screen.getByText('Keine bereitgestellten Teile.')).toBeInTheDocument()
  })

  it('shows the not-found state on error', () => {
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: undefined, isLoading: false, isError: true } as never)
    renderSlip()
    expect(screen.getByText('Auftrag nicht gefunden.')).toBeInTheDocument()
  })
})
