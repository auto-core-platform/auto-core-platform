import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TaskHeader } from './TaskHeader'

registerGermanUiForTests()

vi.mock('./TaskLaborTime', () => ({ TaskLaborTime: () => null }))

afterEach(cleanup)

const header = (priority: MechanicTaskDetail['priority']) =>
  render(
    <TaskHeader
      task={{ taskTitle: 'Bremsen', taskStatus: 'NOT_STARTED', orderNumber: 'WO-1', priority } as MechanicTaskDetail}
      isDone
      onBack={vi.fn()}
      actionState={{} as never}
      actionHandlers={{} as never}
    />,
  )

describe('TaskHeader priority (AUT-3195)', () => {
  it.each([['URGENT', 'Dringend'], ['HIGH', 'Hoch']] as const)('shows %s as text', (priority, label) => {
    header(priority)
    expect(screen.getByRole('heading').parentElement?.textContent).toContain(label)
  })

  it('shows no badge without a priority', () => {
    header(null)
    expect(screen.queryByText(/Dringend|Hoch/)).toBeNull()
  })
})
