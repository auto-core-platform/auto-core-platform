import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import deWorkshop from '../../../../../locales/de/workshop.json'
import MechanicOrderPage from './MechanicOrderPage'

const queue = vi.hoisted(() => ({ data: undefined as unknown, isFetching: false, isError: false, refetch: vi.fn() }))

vi.mock('@/api/mechanic', () => ({ useMechanicQueue: () => queue }))

vi.mock('./MechanicTyreReportPage', () => ({
  default: function TyreStub() {
    const navigate = useNavigate()
    return <button onClick={() => navigate('/workshop/orders/o1', { replace: true })}>close-tyre-dialog</button>
  },
}))

const vehicle = { id: 'v1', make: 'Audi', model: 'A4', year: 2018, plate: 'W-12345AB' }
const task = (taskId: string, taskTitle: string, orderId = 'o1') => ({ taskId, taskTitle, orderId, orderNumber: 'WO-1', vehicle })
const response = (data: unknown[], planned: unknown[] = []) => ({ data, planned, doneToday: [] })

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/workshop/orders/:id" element={<MechanicOrderPage />} />
        <Route path="/mechanic/tasks/:taskId" element={<div>task-detail</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

function expectQueueLink() {
  expect(screen.getByRole('link', { name: deWorkshop.mechanic.accessDenied.backToQueue })).toHaveAttribute('href', '/mechanic/queue')
}

describe('MechanicOrderPage', () => {
  beforeEach(() => {
    queue.data = undefined
    queue.isFetching = false
    queue.isError = false
    queue.refetch.mockReset()
  })

  it('opens the only own task of the order directly', () => {
    queue.data = response([task('t1', 'Räderwechsel'), task('t9', 'Fremd', 'o2')])
    renderAt('/workshop/orders/o1')
    expect(screen.getByText('task-detail')).toBeInTheDocument()
  })

  it('lists several own tasks of this order only, with plate and order number', () => {
    queue.data = response([task('t1', 'Räderwechsel'), task('t2', 'Ölservice'), task('t9', 'Fremd', 'o2')])
    renderAt('/workshop/orders/o1')
    expect(screen.getByRole('heading', { name: 'Auftrag WO-1' })).toBeInTheDocument()
    expect(screen.getByText(/W-12345AB/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Räderwechsel' })).toHaveAttribute('href', '/mechanic/tasks/t1')
    expect(screen.getByRole('link', { name: 'Ölservice' })).toHaveAttribute('href', '/mechanic/tasks/t2')
    expect(screen.queryByText('Fremd')).toBeNull()
  })

  it('says the order is not in the queue and links to it', () => {
    queue.data = response([task('t9', 'Fremd', 'o2')])
    renderAt('/workshop/orders/o1')
    expect(screen.getByText(deWorkshop.mechanic.orderView.noTask)).toBeInTheDocument()
    expectQueueLink()
  })

  it('names a planned order that is not in the queue yet', () => {
    queue.data = response([], [{ orderId: 'o1', orderNumber: 'WO-1', vehicle, taskTitles: ['Pickerl'] }])
    renderAt('/workshop/orders/o1')
    expect(screen.getByText(deWorkshop.mechanic.orderView.planned)).toBeInTheDocument()
    expect(screen.getByText('Pickerl')).toBeInTheDocument()
    expectQueueLink()
  })

  it('does not judge a cached queue that is being refreshed', () => {
    queue.data = response([])
    queue.isFetching = true
    renderAt('/workshop/orders/o1')
    expect(screen.queryByText(deWorkshop.mechanic.orderView.noTask)).toBeNull()
  })

  it('offers retry and the queue when the tasks do not load', () => {
    renderAt('/workshop/orders/o1')
    expect(screen.getByRole('alert')).toHaveTextContent(deWorkshop.mechanic.orderView.loadError)
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.mechanic.queue.tryAgain }))
    expect(queue.refetch).toHaveBeenCalled()
    expectQueueLink()
  })

  it('shows the load error, not stale "not in queue", when a refresh fails', () => {
    queue.data = response([])
    queue.isError = true
    renderAt('/workshop/orders/o1')
    expect(screen.getByRole('alert')).toHaveTextContent(deWorkshop.mechanic.orderView.loadError)
    expect(screen.queryByText(deWorkshop.mechanic.orderView.noTask)).toBeNull()
  })

  it('keeps the tyre report when the measurement dialog drops ?action', () => {
    queue.data = response([])
    renderAt('/workshop/orders/o1?action=recordTyreMeasurement')
    fireEvent.click(screen.getByRole('button', { name: 'close-tyre-dialog' }))
    expect(screen.getByRole('button', { name: 'close-tyre-dialog' })).toBeInTheDocument()
  })
})
