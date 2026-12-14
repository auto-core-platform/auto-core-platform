import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlannerScheduleNotes } from './PlannerScheduleNotes'

describe('PlannerScheduleNotes', () => {
  it('AUT-2521: WHEN the time is locked THEN the reason shows', () => {
    render(<PlannerScheduleNotes timeLocked error={null} scheduledOrderId="wo-1" bayId="b1" pending={false} />)
    expect(screen.getByTestId('planner-time-locked')).toHaveTextContent('Laufender Auftrag: Zeit bleibt unverändert.')
  })

  it('WHEN a save failed THEN the server reason shows inline', () => {
    render(<PlannerScheduleNotes timeLocked={false} error="Grund vom Server" scheduledOrderId="wo-1" bayId="b1" pending={false} />)
    expect(screen.getByTestId('planner-schedule-error')).toHaveTextContent('Grund vom Server')
  })

  it('WHEN no bay is picked THEN the disabled save says why', () => {
    render(<PlannerScheduleNotes timeLocked={false} error={null} scheduledOrderId="wo-1" bayId="" pending={false} />)
    expect(screen.getByTestId('planner-submit-reason')).toHaveTextContent('Bühne wählen, um zu speichern.')
  })

  it('WHEN nothing applies THEN nothing renders', () => {
    const { container } = render(<PlannerScheduleNotes timeLocked={false} error={null} scheduledOrderId={undefined} bayId="" pending={false} />)
    expect(container).toBeEmptyDOMElement()
  })
})
