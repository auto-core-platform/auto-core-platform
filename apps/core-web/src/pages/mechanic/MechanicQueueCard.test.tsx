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

describe('MechanicQueueCard finding answer (AUT-3196)', () => {
  it('shows "Befund beantwortet" only once the advisor answered', () => {
    const { rerender } = render(<MemoryRouter><MechanicQueueCard item={item('IN_PROGRESS')} /></MemoryRouter>)
    expect(screen.queryByText('Befund beantwortet')).toBeNull()

    rerender(
      <MemoryRouter>
        <MechanicQueueCard item={{ ...item('IN_PROGRESS'), findingAnswered: true }} />
      </MemoryRouter>,
    )
    expect(screen.getByText('Befund beantwortet')).toBeInTheDocument()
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

describe('MechanicQueueCard priority and pickup promise (AUT-3195)', () => {
  const card = (extra: Partial<MechanicQueueItem>) =>
    render(<MemoryRouter><MechanicQueueCard item={{ ...item('NOT_STARTED'), ...extra }} /></MemoryRouter>)

  it.each([['URGENT', 'Dringend'], ['HIGH', 'Hoch']] as const)('shows %s as text', (priority, label) => {
    card({ priority })
    expect(screen.getByRole('link').textContent).toContain(label)
  })

  it.each(['NORMAL', null] as const)('shows no badge for %s', (priority) => {
    card({ priority })
    expect(screen.queryByText(/Dringend|Hoch/)).toBeNull()
  })

  it('shows the promised pickup as "Fertig bis", not the appointment end', () => {
    // Relative to the real clock: the card compares with "now".
    const promised = new Date(Date.now() + 3 * 86_400_000)
    const appointmentEnd = new Date(Date.now() + 6 * 86_400_000)
    card({ pickupPromisedAt: promised.toISOString(), orderScheduledEndAt: appointmentEnd.toISOString() })
    const day = String(promised.getDate()).padStart(2, '0')
    expect(screen.getByText(new RegExp(`^Fertig bis ${day}\\.`))).toBeTruthy()
  })

  it('marks a pickup promise of an earlier day as overdue', () => {
    card({ pickupPromisedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() })
    expect(screen.getByText(/^Fertig bis .* – überfällig$/)).toBeTruthy()
  })
})

describe('MechanicQueueCard workshop note (AUT-3207)', () => {
  const card = (hasWorkshopNote: boolean) =>
    render(<MemoryRouter><MechanicQueueCard item={{ ...item('NOT_STARTED'), hasWorkshopNote }} /></MemoryRouter>)

  it('marks a card whose order has a note', () => {
    card(true)
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Hinweis an die Werkstatt')
  })

  it('shows no mark without a note', () => {
    card(false)
    expect(screen.queryByRole('img', { name: 'Hinweis an die Werkstatt' })).toBeNull()
  })
})

describe('MechanicQueueCard pause reason (AUT-3200)', () => {
  const lastPause = {
    reason: 'OTHER' as const,
    note: 'rechte Seite fehlt noch',
    pausedAt: '2026-05-04T14:02:00.000Z',
    predecessorName: 'Lukas Hofer',
  }
  const card = (extra: Partial<MechanicQueueItem>) =>
    render(<MemoryRouter><MechanicQueueCard item={{ ...item('PAUSED'), ...extra }} /></MemoryRouter>)

  it('shows the reason text shortened to one line', () => {
    card({ lastPause })
    const line = screen.getByTestId('mechanic-queue-card-pause-reason')
    expect(line.textContent).toBe('rechte Seite fehlt noch')
    expect(line.className).toContain('truncate')
  })

  it.each([
    ['without a pause', {}],
    ['without a reason', { lastPause: { ...lastPause, reason: null, note: null } }],
    ['while running', { lastPause, hasOpenLaborEntry: true }],
  ])('shows no reason line %s', (_name, extra) => {
    card(extra)
    expect(screen.queryByTestId('mechanic-queue-card-pause-reason')).toBeNull()
  })
})
