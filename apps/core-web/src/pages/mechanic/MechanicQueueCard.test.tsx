import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MechanicQueueItem } from '@/api/mechanic'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MechanicQueueCard } from './MechanicQueueCard'

registerGermanUiForTests()

const mutate = vi.fn()
vi.mock('@/api/mechanic', () => ({ useStartTask: () => ({ mutate, isPending: false }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const item = (taskStatus: string) =>
  ({
    taskId: 't-1',
    taskTitle: 'Bremsbeläge vorne',
    taskStatus,
    orderNumber: 'WO-1',
    vehicle: { plate: 'W-1', make: 'VW', model: 'Golf' },
    sequence: 0,
    hasOpenLaborEntry: false,
    partLines: [],
  }) as unknown as MechanicQueueItem

afterEach(() => {
  cleanup()
  mutate.mockClear()
})

describe('MechanicQueueCard resume (AUT-2319)', () => {
  it('offers one-tap "Fortsetzen" on a paused task', () => {
    render(<MemoryRouter><MechanicQueueCard item={item('PAUSED')} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Fortsetzen' }))
    expect(mutate).toHaveBeenCalledWith({ taskId: 't-1' }, expect.any(Object))
  })

  it('shows no resume action on a running task', () => {
    render(<MemoryRouter><MechanicQueueCard item={item('IN_PROGRESS')} /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: 'Fortsetzen' })).toBeNull()
  })
})

describe('MechanicQueueCard site (AUT-3193)', () => {
  const renderCard = (siteName: string | null) =>
    render(
      <MemoryRouter>
        <MechanicQueueCard item={{ ...item('NOT_STARTED'), siteName }} />
      </MemoryRouter>,
    )

  it('names the site of the task', () => {
    renderCard('Graz')
    expect(screen.getByText('Standort: Graz')).toBeInTheDocument()
  })

  it('shows no site for a mechanic with one site', () => {
    renderCard(null)
    expect(screen.queryByText(/Standort/)).not.toBeInTheDocument()
  })
})
