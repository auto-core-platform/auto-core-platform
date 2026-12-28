import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { OrderPickupField } from './OrderPickupField'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import type { WorkshopOrder } from '@/api/types'
import { openOrderConflictView } from '../order-field-conflict-store'

vi.mock('@/api/workshop')
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const op = deWorkshop.orderHeader.pickup
const order = (pickup: string | null) => ({ id: 'o1', pickup_promised_at: pickup }) as unknown as WorkshopOrder

function mockUpdate(mutateAsync: ReturnType<typeof vi.fn>) {
  ;(workshopApi.useUpdateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync, isPending: false })
}

describe('OrderPickupField (AUT-1962)', () => {
  afterEach(cleanup)

  it('shows the promised date and time and saves a new one', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    mockUpdate(mutateAsync)
    render(<OrderPickupField order={order('2026-12-10T16:00:00.000Z')} canEdit />)
    expect(screen.getByTestId('order-pickup-value')).toHaveTextContent('10.12.2026')
    expect(screen.getByTestId('order-pickup-value')).toHaveTextContent('17:00')

    fireEvent.click(screen.getByTestId('order-pickup-trigger'))
    fireEvent.change(await screen.findByLabelText(op.label), { target: { value: '2026-12-11T09:30' } })
    fireEvent.click(screen.getByRole('button', { name: op.save }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'o1',
        pickupPromisedAt: '2026-12-11T08:30:00.000Z',
        expectedPickupPromisedAt: '2026-12-10T16:00:00.000Z',
      }),
    )
  })

  it('clears the promise and shows a toast when saving fails', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('boom'))
    mockUpdate(mutateAsync)
    render(<OrderPickupField order={order('2026-12-10T16:00:00.000Z')} canEdit />)
    fireEvent.click(screen.getByTestId('order-pickup-trigger'))
    fireEvent.click(await screen.findByRole('button', { name: op.clear }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'o1', pickupPromisedAt: null })))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(op.saveFailed))
  })

  it('keeps the own input and names the new value when a colleague changed the promise (AUT-4018)', async () => {
    const stale = Object.assign(new Error('stale'), { status: 409, data: { code: 'WORKSHOP_ORDER_FIELD_STALE' } })
    const mutateAsync = vi.fn().mockRejectedValueOnce(stale).mockResolvedValue({})
    mockUpdate(mutateAsync)
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockResolvedValue(order('2026-12-12T13:00:00.000Z'))
    const leavePage = openOrderConflictView('o1')
    render(<OrderPickupField order={order('2026-12-10T16:00:00.000Z')} canEdit />)
    fireEvent.click(screen.getByTestId('order-pickup-trigger'))
    fireEvent.change(await screen.findByLabelText(op.label), { target: { value: '2026-12-11T09:30' } })
    fireEvent.click(screen.getByRole('button', { name: op.save }))

    expect(await screen.findByTestId('order-pickup-conflict')).toHaveTextContent('12.12.2026')
    expect(screen.getByLabelText(op.label)).toHaveValue('2026-12-11T09:30')
    expect(toast.error).not.toHaveBeenCalledWith(op.saveFailed)

    // Saving again is the deliberate overwrite of the value now shown.
    fireEvent.click(screen.getByRole('button', { name: op.save }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenLastCalledWith({
        id: 'o1',
        pickupPromisedAt: '2026-12-11T08:30:00.000Z',
        expectedPickupPromisedAt: '2026-12-12T13:00:00.000Z',
      }),
    )
    leavePage()
  })

  it('says so when the page was left before the 409 arrived (AUT-4018)', async () => {
    let refuse!: (reason: unknown) => void
    mockUpdate(vi.fn().mockReturnValue(new Promise((_resolve, reject) => (refuse = reject))))
    vi.mocked(workshopApi.fetchLatestWorkshopOrder).mockResolvedValue(order('2026-12-12T13:00:00.000Z'))
    const view = render(<OrderPickupField order={order('2026-12-10T16:00:00.000Z')} canEdit />)
    fireEvent.click(screen.getByTestId('order-pickup-trigger'))
    fireEvent.click(await screen.findByRole('button', { name: op.save }))
    view.unmount()

    refuse(Object.assign(new Error('stale'), { status: 409, data: { code: 'WORKSHOP_ORDER_FIELD_STALE' } }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ duration: Infinity })),
    )
  })

  it('shows that nothing is promised and no editor for a locked order', () => {
    mockUpdate(vi.fn())
    render(<OrderPickupField order={order(null)} canEdit={false} />)
    expect(screen.getByTestId('order-pickup-value')).toHaveTextContent(deWorkshop.orderPage.facts.none)
    expect(screen.queryByTestId('order-pickup-trigger')).toBeNull()
  })
})
