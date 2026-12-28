import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkshopOrderProgress, summarizeTasks } from './WorkshopOrderProgress'
import type { BoardOrder } from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'

type Task = BoardOrder['tasks'][number]
const task = (over: Partial<Task>): Task =>
  ({ id: 't', title: 'Ölservice', status: 'NOT_STARTED', mechanicId: null, lineItems: [], ...over }) as Task
const order = (tasks: Task[]) => ({ id: 'o1', tasks }) as BoardOrder

afterEach(cleanup)

describe('WorkshopOrderProgress', () => {
  it('shows done/total tasks', () => {
    render(<WorkshopOrderProgress order={order([task({ id: 'a', status: 'DONE' }), task({ id: 'b' })])} />)
    expect(screen.getByTestId('order-card-progress-count-o1').textContent).toBe('Ölservice+1 · 1/2')
  })

  it('names a single work with its progress, without "+N" (AUT-3741)', () => {
    render(<WorkshopOrderProgress order={order([task({})])} />)
    expect(screen.getByTestId('order-card-progress-count-o1').textContent).toBe('Ölservice· 0/1')
  })

  it('shows who is clocked in and since when', () => {
    render(
      <WorkshopOrderProgress
        order={order([task({ status: 'IN_PROGRESS', runningSince: '2026-12-07T07:12:00.000Z', runningMechanicName: 'Lukas' })])}
      />,
    )
    expect(screen.getByTestId('order-card-running-o1').textContent).toMatch(/Läuft seit .* \(Lukas\)/)
  })

  it('shows the pause reason', () => {
    render(<WorkshopOrderProgress order={order([task({ status: 'PAUSED', pauseReason: 'WAITING_PARTS' })])} />)
    expect(screen.getByTestId('order-card-paused-o1').textContent).toBe('Pausiert: wartet auf Teile')
  })

  it.each([
    ['ATTENDANCE_PUNCH', 'Pausiert: ausgestempelt'],
    ['AUTO_SHIFT_CLOSE', 'Pausiert: Schichtende'],
    ['OTHER', 'Pausiert: Sonstiges'],
  ] as const)('tells a punch close from the nightly close and a manual pause: %s (AUT-2319)', (pauseReason, text) => {
    render(<WorkshopOrderProgress order={order([task({ status: 'PAUSED', pauseReason })])} />)
    expect(screen.getByTestId('order-card-paused-o1').textContent).toBe(text)
  })

  it('shows the note of an OTHER pause', () => {
    render(
      <WorkshopOrderProgress
        order={order([task({ status: 'PAUSED', pauseReason: 'OTHER', pauseNote: 'Bühne belegt' })])}
      />,
    )
    expect(screen.getByTestId('order-card-paused-o1').textContent).toBe('Pausiert: Sonstiges: Bühne belegt')
  })

  it('expands the task list', () => {
    render(<WorkshopOrderProgress order={order([task({})])} />)
    expect(screen.queryByRole('list')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderCard.tasksToggle }))
    expect(screen.getByRole('listitem').textContent).toContain('Ölservice')
  })

  it('renders nothing for orders without tasks', () => {
    const { container } = render(<WorkshopOrderProgress order={order([])} />)
    expect(container.innerHTML).toBe('')
    expect(summarizeTasks([]).total).toBe(0)
  })
})
