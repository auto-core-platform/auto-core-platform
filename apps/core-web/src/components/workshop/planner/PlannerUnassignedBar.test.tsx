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

function renderBar(orders: PlannerUnassignedOrder[], onSchedule = vi.fn(), total = orders.length) {
  render(
    <MemoryRouter>
      <PlannerUnassignedBar orders={orders} total={total} timezone="Europe/Vienna" onSchedule={onSchedule} />
    </MemoryRouter>,
  )
  return onSchedule
}

describe('PlannerUnassignedBar', () => {
  it('WHEN more orders exist than are listed THEN the heading shows the total and a show-all link', () => {
    renderBar([order], vi.fn(), 45)
    expect(screen.getByRole('heading', { name: 'Ohne Arbeitsplatz (45)' })).toBeVisible()
    expect(screen.getByTestId('planner-unassigned-show-all')).toHaveAttribute('href', '/workshop/orders')
  })

  it('AUT-4906: WHEN a service advisor is chosen THEN the show-all link keeps that filter', () => {
    render(
      <MemoryRouter>
        <PlannerUnassignedBar orders={[order]} total={45} timezone="Europe/Vienna" serviceAdvisor="me" onSchedule={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('planner-unassigned-show-all')).toHaveAttribute('href', '/workshop/orders?filter_serviceAdvisorId=me')
  })

  it('WHEN every order is listed THEN there is no show-all link', () => {
    renderBar([order])
    expect(screen.queryByTestId('planner-unassigned-show-all')).toBeNull()
  })

  it('WHEN orders have no bay THEN it shows the count, order, mechanic and time and links the order', () => {
    renderBar([order])

    expect(screen.getByRole('heading', { name: 'Ohne Arbeitsplatz (1)' })).toBeVisible()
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

  it('AUT-2521: WHEN the order is running THEN the action reads "Bühne zuweisen" instead of "Einplanen"', () => {
    const running = { ...order, status: 'IN_PROGRESS' as const }
    const onSchedule = renderBar([running])
    expect(screen.queryByRole('button', { name: 'WO-2026-0009 einplanen' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Bühne für WO-2026-0009 zuweisen' }))
    expect(onSchedule).toHaveBeenCalledWith(running)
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

  it('WHEN the vehicle has no make/model THEN the line shows only the plate without separators (AUT-2333)', () => {
    renderBar([{ ...order, vehicle: { id: 'v-2', make: '', model: '', year: 0, plate: 'W-777 EN' } }])
    const text = screen.getByText('W-777 EN', { exact: false }).textContent ?? ''
    expect(text).toMatch(/^W-777 EN · Lukas Hofer/)
  })
})
