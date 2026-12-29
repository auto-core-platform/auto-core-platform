import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import MechanicTyreReportPage from './MechanicTyreReportPage'

const api = vi.hoisted(() => ({ task: undefined as unknown, queue: undefined as unknown }))

vi.mock('@/api/mechanic', () => ({
  useMechanicTaskDetail: () => ({ data: api.task }),
  useMechanicQueue: () => ({ data: api.queue }),
}))

vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({
  TyreMeasurementSection: () => <div>tyre-section</div>,
}))

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/workshop/orders/:id" element={<MechanicTyreReportPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const vehicle = { id: 'v1', make: 'Audi', model: 'A4', year: 2018, plate: 'W-12345AB' }

describe('MechanicTyreReportPage', () => {
  beforeEach(() => {
    api.task = undefined
    api.queue = undefined
  })

  it('names plate, car and order number from the task', () => {
    api.task = { orderId: 'o1', orderNumber: 'WO-1', vehicle }
    renderAt('/workshop/orders/o1?taskId=t1')
    expect(screen.getByTestId('tyre-report-subject')).toHaveTextContent(/W-12345AB.*Audi A4.*Auftrag WO-1/)
  })

  it('names plate and order number from the own queue without a task id', () => {
    api.queue = { data: [{ orderId: 'o1', orderNumber: 'WO-1', vehicle }], planned: [] }
    renderAt('/workshop/orders/o1?action=recordTyreMeasurement')
    expect(screen.getByTestId('tyre-report-subject')).toHaveTextContent(/W-12345AB.*Auftrag WO-1/)
  })

  it('shows no subject for a task of another order', () => {
    api.task = { orderId: 'o2', orderNumber: 'WO-2', vehicle }
    renderAt('/workshop/orders/o1?taskId=t1')
    expect(screen.queryByTestId('tyre-report-subject')).toBeNull()
  })

  it('links back to the task when opened from a task', () => {
    renderAt('/workshop/orders/o1?taskId=t1')
    expect(screen.getByRole('link', { name: /Zurück zur Aufgabe/ })).toHaveAttribute('href', '/mechanic/tasks/t1')
    expect(screen.getByText('tyre-section')).toBeInTheDocument()
  })

  it('shows no back link without a task', () => {
    renderAt('/workshop/orders/o1')
    expect(screen.queryByRole('link')).toBeNull()
  })
})
