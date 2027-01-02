import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopTask } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckoutMissingWork } from './CheckoutMissingWork'
import { TaskClockedLine } from './TaskClockedLine'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})

/** A fixed time: with the real one the minute may change while the test runs. */
const NOW = new Date('2026-12-04T10:00:00.000Z')

const TASKS = [
  { id: 't1', title: 'Bremsen', trackedHours: 2.5, lineItems: [{ id: 'l1', type: 'LABOR', qty: 1, unitPrice: 50, standardAw: 1 }] },
  { id: 't2', title: 'Diagnose', runningStartedAt: [new Date(NOW.getTime() - 75 * 60_000).toISOString()], lineItems: [] },
] as unknown as WorkshopTask[]

function renderList(props: Partial<Parameters<typeof CheckoutMissingWork>[0]> = {}) {
  const onUpdateTaskLines = vi.fn().mockResolvedValue(true)
  const view = render(
    <MemoryRouter>
      <CheckoutMissingWork orderId='o1' tasks={TASKS} canEdit onUpdateTaskLines={onUpdateTaskLines} {...props} />
    </MemoryRouter>,
  )
  return { ...view, onUpdateTaskLines }
}

describe('CheckoutMissingWork (AUT-4060)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    await registerGermanUiForTests()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('names time without a labor line and more clocked than billed, with the running time marked', () => {
    renderList()
    const [brakes, diagnosis] = screen.getAllByRole('listitem')
    expect(brakes).toHaveTextContent('Bremsen: 2,50 h gestempelt, 1,00 h verrechnet')
    expect(brakes).not.toHaveTextContent('läuft')
    expect(diagnosis).toHaveTextContent('Diagnose: 1,25 h gestempelt, keine Arbeit · läuft')
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('"Übernehmen" sets the quantity of the labor line to the clocked time', () => {
    const { onUpdateTaskLines } = renderList()
    fireEvent.click(screen.getByRole('button', { name: 'Zeit übernehmen: Bremsen' }))
    expect(onUpdateTaskLines).toHaveBeenCalledWith('t1', expect.any(Function))
    const update = onUpdateTaskLines.mock.calls[0][1]
    expect(update(TASKS[0].lineItems)).toMatchObject([{ id: 'l1', qty: 2.5 }])
  })

  it('offers no "Übernehmen" to someone who cannot edit positions', () => {
    renderList({ canEdit: false })
    expect(screen.getByTestId('checkout-missing-work')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders nothing when nothing is missing', () => {
    renderList({ tasks: [] })
    expect(screen.queryByTestId('checkout-missing-work')).not.toBeInTheDocument()
  })

  it('speaks English', async () => {
    await changeUiLanguage('en')
    renderList()
    expect(screen.getByRole('heading', { name: 'What is missing?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply clocked time: Bremsen' })).toHaveTextContent('Apply')
  })

  it('shows Soll, Gestempelt and Verrechnet per task, and nothing without time', () => {
    render(<><TaskClockedLine task={TASKS[0]} /><TaskClockedLine task={TASKS[1]} /><TaskClockedLine task={{ ...TASKS[0], id: 't3', trackedHours: 0 }} /></>)
    expect(screen.getByTestId('task-clocked-t1')).toHaveTextContent('Soll 1,00 · Gestempelt 2,50 · Verrechnet 1,00')
    expect(screen.getByTestId('task-clocked-t2')).toHaveTextContent('Soll – · Gestempelt 1,25 · Verrechnet 0,00 · läuft')
    expect(screen.queryByTestId('task-clocked-t3')).not.toBeInTheDocument()
  })
})
