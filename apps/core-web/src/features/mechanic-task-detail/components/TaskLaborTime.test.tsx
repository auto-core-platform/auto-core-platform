import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { TaskLaborTime } from './TaskLaborTime'

const STARTED = '2026-05-01T08:12:00.000Z'

function makeTask(overrides: Partial<MechanicTaskDetail> = {}): MechanicTaskDetail {
  return {
    taskId: 't1',
    taskTitle: 'Ölservice',
    taskStatus: 'IN_PROGRESS',
    hasOpenLaborEntry: true,
    laborStartedAt: STARTED,
    laborMinutesTotal: 24,
    orderId: 'o1',
    orderNumber: 'WO-1',
    odometer: 1,
    vehicle: { id: 'v', make: 'VW', model: 'Golf', year: 2020 },
    sequence: 1,
    blockedByParts: false,
    lineItems: [
      { id: 'l1', type: 'LABOR', description: 'Öl', qty: 0.6, blocksCompletion: false },
    ],
    createdAt: STARTED,
    updatedAt: STARTED,
    ...overrides,
  } as MechanicTaskDetail
}

describe('TaskLaborTime', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows start time and booked vs planned hours without prices', () => {
    render(<TaskLaborTime task={makeTask()} isDone={false} />)
    const box = screen.getByTestId('task-labor-time')
    expect(box).toHaveTextContent(/läuft seit \d{2}:\d{2} · gesamt 0,4 von 0,6 Std\./)
    expect(box.textContent).not.toMatch(/€|EUR/)
    expect(screen.queryByText(/Vorgabe überschritten/)).not.toBeInTheDocument()
  })

  it.each([
    [2, 'gesamt 2 Min. von 1,0 Std.'],
    [5, 'gesamt 5 Min. von 1,0 Std.'],
    [6, 'gesamt 0,1 von 1,0 Std.'],
  ])('shows %i booked minutes as "%s"', (laborMinutesTotal, text) => {
    const task = makeTask({
      laborMinutesTotal,
      hasOpenLaborEntry: false,
      laborStartedAt: null,
      lineItems: [{ id: 'l1', type: 'LABOR', description: 'Öl', qty: 1, blocksCompletion: false }],
    } as Partial<MechanicTaskDetail>)
    render(<TaskLaborTime task={task} isDone />)
    const box = screen.getByTestId('task-labor-time')
    expect(box).toHaveTextContent(text)
    expect(box.textContent).not.toContain('0,0')
  })

  it('shows minutes without an estimate', () => {
    const task = makeTask({ laborMinutesTotal: 2, hasOpenLaborEntry: false, laborStartedAt: null, lineItems: [] } as Partial<MechanicTaskDetail>)
    render(<TaskLaborTime task={task} isDone />)
    expect(screen.getByTestId('task-labor-time')).toHaveTextContent(/^gesamt 2 Min\.$/)
  })

  it('switches from minutes to hours while the timer runs', () => {
    const task = makeTask({
      laborMinutesTotal: 4,
      lineItems: [{ id: 'l1', type: 'LABOR', description: 'Öl', qty: 1, blocksCompletion: false }],
    } as Partial<MechanicTaskDetail>)
    render(<TaskLaborTime task={task} isDone={false} />)
    expect(screen.getByTestId('task-labor-time')).toHaveTextContent(/läuft seit \d{2}:\d{2} · gesamt 4 Min\. von 1,0 Std\./)
    act(() => {
      vi.advanceTimersByTime(2 * 60_000)
    })
    expect(screen.getByTestId('task-labor-time')).toHaveTextContent(/läuft seit \d{2}:\d{2} · gesamt 0,1 von 1,0 Std\./)
  })

  it('ticks live and warns once the estimate is reached', () => {
    render(<TaskLaborTime task={makeTask()} isDone={false} />)
    act(() => {
      vi.advanceTimersByTime(12 * 60_000)
    })
    expect(screen.getByTestId('task-labor-time')).toHaveTextContent('gesamt 0,6 von 0,6 Std.')
    expect(screen.getByText(/Vorgabe überschritten/)).toBeInTheDocument()
  })

  it('focuses the finding block from the overrun hint', () => {
    const area = document.createElement('textarea')
    area.id = 'mechanic-finding-notes'
    area.scrollIntoView = vi.fn()
    document.body.appendChild(area)
    render(<TaskLaborTime task={makeTask({ laborMinutesTotal: 40 })} isDone={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Zum Befund' }))
    expect(document.activeElement).toBe(area)
    area.remove()
  })

  it('renders nothing before any labor is booked and no warning when done', () => {
    const { container, rerender } = render(
      <TaskLaborTime
        task={makeTask({ hasOpenLaborEntry: false, laborStartedAt: null, laborMinutesTotal: 0 })}
        isDone={false}
      />,
    )
    expect(container).toBeEmptyDOMElement()
    rerender(
      <TaskLaborTime
        task={makeTask({ hasOpenLaborEntry: false, laborStartedAt: null, laborMinutesTotal: 50 })}
        isDone
      />,
    )
    expect(screen.getByTestId('task-labor-time')).toHaveTextContent('gesamt 0,8 von 0,6 Std.')
    expect(screen.queryByText(/Vorgabe überschritten/)).not.toBeInTheDocument()
  })
})
