import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { LastPause } from '../last-pause'
import { TaskLastPause } from './TaskLastPause'
import { TaskLaborTime } from './TaskLaborTime'

registerGermanUiForTests()

afterEach(cleanup)

const pause: LastPause = {
  reason: 'OTHER',
  note: 'Schicht zu Ende, rechte Seite fehlt noch',
  pausedAt: '2026-05-04T14:02:00.000Z',
  predecessorName: 'Lukas Hofer',
}

const task = (lastPause: LastPause | null, extra: Partial<MechanicTaskDetail> = {}) =>
  ({
    taskStatus: 'PAUSED',
    hasOpenLaborEntry: false,
    laborMinutesTotal: 90,
    lineItems: [],
    lastPause,
    ...extra,
  }) as unknown as MechanicTaskDetail

const line = () => screen.queryByTestId('task-last-pause')?.textContent ?? null

describe('TaskLastPause (AUT-3200)', () => {
  it('shows predecessor, time and reason text after a handover, beside the booked time', () => {
    render(
      <>
        <TaskLastPause task={task(pause)} />
        <TaskLaborTime task={task(pause)} isDone={false} />
      </>,
    )
    expect(line()).toBe('Pausiert von Lukas Hofer, 04.05.2026, 16:02 – Schicht zu Ende, rechte Seite fehlt noch')
    expect(screen.getByTestId('task-labor-time').textContent).toContain('1,5 Std.')
  })

  it('shows the own reason without a name', () => {
    render(<TaskLastPause task={task({ ...pause, reason: 'WAITING_PARTS', note: null, predecessorName: null })} />)
    expect(line()).toBe('Pausiert 04.05.2026, 16:02 – wartet auf Teile')
  })

  it('names the predecessor when the office ended the time without a reason', () => {
    render(<TaskLastPause task={task({ ...pause, reason: null, note: null }, { taskStatus: 'IN_PROGRESS' })} />)
    expect(line()).toBe('Zuletzt Lukas Hofer, 04.05.2026, 16:02')
  })

  it.each([
    ['there is no pause', task(null)],
    ['the task runs again', task(pause, { hasOpenLaborEntry: true })],
    ['the task is done', task(pause, { taskStatus: 'DONE' })],
  ])('shows nothing when %s', (_name, value) => {
    render(<TaskLastPause task={value} />)
    expect(line()).toBeNull()
  })
})
