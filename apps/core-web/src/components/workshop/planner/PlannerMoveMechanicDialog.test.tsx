import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PlannerMoveMechanicDialog } from './PlannerMoveMechanicDialog'

const conflict = {
  orderId: '1',
  orderNumber: 'WO-1',
  bayId: 'bay-1',
  startIso: '2026-08-21T06:00:00.000Z',
  durationMs: 3_600_000,
  mechanicId: 'm1',
  status: 'SCHEDULED',
  mechanicName: 'Lukas',
  date: '2026-08-21',
  away: null,
  overlapOrderNumber: 'WO-2',
}

describe('PlannerMoveMechanicDialog wording (AUT-4140)', () => {
  it.each([
    [false, 'WO-1 trotzdem verschieben?', 'Trotzdem verschieben'],
    [true, 'Dauer von WO-1 trotzdem ändern?', 'Trotzdem ändern'],
  ])('words a duration change (%s) as such', (durationChange, question, button) => {
    render(
      <PlannerMoveMechanicDialog
        conflict={{ ...conflict, durationChange }}
        mechanicName="Lukas"
        options={[]}
        canAssign={false}
        onChangeMechanic={vi.fn()}
        onWithoutMechanic={vi.fn()}
        onAnyway={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByRole('alertdialog').textContent).toContain(`Überschneidung mit Auftrag WO-2. ${question}`)
    expect(screen.getAllByRole('button').map((item) => item.textContent)).toContain(button)
  })
})
