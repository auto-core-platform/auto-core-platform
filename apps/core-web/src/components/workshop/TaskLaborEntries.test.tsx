import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { laborCorrectionBlock, TaskLaborEntries } from './TaskLaborEntries'

registerGermanUiForTests()

const state = vi.hoisted(() => ({
  role: 'ADMIN' as 'ADMIN' | 'SALES' | 'TECH',
  entries: [] as unknown[],
  isError: false,
  mutate: vi.fn(),
}))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/api/workshop', () => ({ useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }) }))
vi.mock('@/api/workshop-labor-entries', () => ({
  useWorkshopTaskLaborEntries: () => ({ data: state.entries, isError: state.isError }),
  useCorrectWorkshopTaskLaborEntry: () => ({ mutate: state.mutate, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const forgotten = {
  id: 'labor-1',
  employeeId: 'emp-1',
  employeeName: 'Max Mechaniker',
  startedAt: '2026-12-04T07:00:00.000Z',
  endedAt: '2026-12-04T22:59:00.000Z',
  pauseReason: 'AUTO_SHIFT_CLOSE',
  needsReview: true,
}

describe('TaskLaborEntries (AUT-3001)', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
    state.entries = [forgotten]
    state.isError = false
    state.mutate.mockReset()
  })
  afterEach(cleanup)

  it('marks clocked time outside the attendance as "Prüfen"', () => {
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(screen.getByText('Max Mechaniker', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Prüfen')).toBeInTheDocument()
  })

  it('counts the hour that is shown, whatever the seconds of the start (AUT-4961)', () => {
    state.entries = [{ ...forgotten, startedAt: '2026-12-04T07:00:28.000Z', endedAt: '2026-12-04T08:00:00.000Z' }]
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(screen.getByTestId('task-labor-entries-t1')).toHaveTextContent('1,00 h')
  })

  it('shows no mark for time inside the attendance', () => {
    state.entries = [{ ...forgotten, needsReview: false }]
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(screen.queryByText('Prüfen')).toBeNull()
  })

  it('shows nothing while no time is stamped', () => {
    state.entries = []
    const { container } = render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the load error', () => {
    state.entries = []
    state.isError = true
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(screen.getByRole('alert')).toHaveTextContent('Gestempelte Zeit konnte nicht geladen werden')
  })

  it.each(['SALES', 'TECH'] as const)('hides the section from role %s', (role) => {
    state.role = role
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    expect(screen.queryByTestId('task-labor-entries-t1')).toBeNull()
  })

  it('blocks saving without a reason and says why, then sends end and reason', () => {
    render(<TaskLaborEntries orderId='o1' taskId='t1' taskTitle='Bremsen' />)
    fireEvent.click(screen.getByRole('button', { name: 'Korrigieren' }))
    const save = screen.getByRole('button', { name: 'Speichern' })
    expect(save).toBeDisabled()
    expect(screen.getByText('Grund fehlt')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Ende'), { target: { value: '16:00' } })
    fireEvent.change(screen.getByLabelText('Grund'), { target: { value: 'Ausstempeln vergessen' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    expect(state.mutate).toHaveBeenCalledWith(
      { orderId: 'o1', taskId: 't1', entryId: 'labor-1', payload: { endedAt: '2026-12-04T15:00:00.000Z', reason: 'Ausstempeln vergessen' } },
      expect.any(Object),
    )
  })
})

describe('laborCorrectionBlock', () => {
  it('names the first missing thing', () => {
    expect(laborCorrectionBlock({ date: '', time: '', reason: '' }, 'Europe/Vienna')).toBe('time')
    expect(laborCorrectionBlock({ date: '2026-12-04', time: '16:00', reason: ' ' }, 'Europe/Vienna')).toBe('reason')
    expect(laborCorrectionBlock({ date: '2999-01-01', time: '16:00', reason: 'x' }, 'Europe/Vienna')).toBe('future')
    expect(laborCorrectionBlock({ date: '2026-12-04', time: '16:00', reason: 'x' }, 'Europe/Vienna')).toBeNull()
  })
})
