import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { PlannerUnassignedBar, type PlannerUnassignedOrder } from './PlannerUnassignedBar'

const order: PlannerUnassignedOrder = {
  orderId: 'wo-9',
  orderNumber: 'WO-2026-0009',
  status: 'INTAKE',
  mechanicId: 'm-1',
  mechanicName: 'Lukas Hofer',
  scheduledStartAt: '2026-12-06T11:00:00.000Z',
  scheduledEndAt: '2026-12-06T13:00:00.000Z',
  customer: null,
  vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-1A' },
}

function renderBar(orders: PlannerUnassignedOrder[], onSchedule = vi.fn()) {
  render(
    <MemoryRouter>
      <PlannerUnassignedBar orders={orders} timezone="Europe/Vienna" onSchedule={onSchedule} />
    </MemoryRouter>,
  )
  return onSchedule
}

describe('PlannerUnassignedBar', () => {
  it('WHEN orders have no bay THEN it shows the count, order, mechanic and time and links the order', () => {
    renderBar([order])

    expect(screen.getByRole('heading', { name: 'Ohne Bühne (1)' })).toBeVisible()
    const row = screen.getByTestId('planner-unassigned-wo-9')
    expect(row).toHaveTextContent('Lukas Hofer')
    expect(row).toHaveTextContent('12:00')
    expect(screen.getByRole('link', { name: 'WO-2026-0009' })).toHaveAttribute('href', '/workshop/orders/wo-9')
  })

  it('WHEN Einplanen is clicked THEN the order is handed to onSchedule', () => {
    const onSchedule = renderBar([order])
    fireEvent.click(screen.getByRole('button', { name: 'WO-2026-0009 einplanen' }))
    expect(onSchedule).toHaveBeenCalledWith(order)
  })

  it('WHEN an order has neither mechanic nor slot THEN placeholders show', () => {
    renderBar([{ ...order, mechanicName: null, scheduledStartAt: null, scheduledEndAt: null }])
    const row = screen.getByTestId('planner-unassigned-wo-9')
    expect(row).toHaveTextContent('Kein Mechaniker')
    expect(row).toHaveTextContent('Kein Termin')
  })

  it('WHEN the list is empty THEN nothing renders', () => {
    renderBar([])
    expect(screen.queryByTestId('planner-unassigned')).toBeNull()
  })
})
