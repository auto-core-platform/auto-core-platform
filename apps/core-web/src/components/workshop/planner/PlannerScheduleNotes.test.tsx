import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PlannerScheduleNotes } from './PlannerScheduleNotes'

describe('PlannerScheduleNotes', () => {
  it('AUT-2521: WHEN the time is locked THEN the reason shows', () => {
    render(<PlannerScheduleNotes timeLocked error={null} scheduledOrderId="wo-1" bayId="b1" startAt="2026-12-14T08:00:00.000Z" endAt="2026-12-14T09:00:00.000Z" pending={false} />)
    expect(screen.getByTestId('planner-time-locked')).toHaveTextContent('Laufender Auftrag: Zeit bleibt unverändert.')
  })

  it('WHEN a save failed THEN the server reason shows inline', () => {
    render(<PlannerScheduleNotes timeLocked={false} error="Grund vom Server" scheduledOrderId="wo-1" bayId="b1" startAt="2026-12-14T08:00:00.000Z" endAt="2026-12-14T09:00:00.000Z" pending={false} />)
    expect(screen.getByTestId('planner-schedule-error')).toHaveTextContent('Grund vom Server')
  })

  it('WHEN no bay is picked THEN the disabled save says why', () => {
    render(<PlannerScheduleNotes timeLocked={false} error={null} scheduledOrderId="wo-1" bayId="" startAt="" endAt="" pending={false} />)
    expect(screen.getByTestId('planner-submit-reason')).toHaveTextContent('Bühne wählen, um zu speichern.')
  })

  it('AUT-2521: WHEN a bay is picked but the window is empty THEN the disabled save names the time', () => {
    render(<PlannerScheduleNotes timeLocked={false} error={null} scheduledOrderId="wo-1" bayId="b1" startAt="" endAt="" pending={false} />)
    expect(screen.getByTestId('planner-submit-reason')).toHaveTextContent('Gültige Zeit wählen, um zu speichern.')
  })

  it('WHEN nothing applies THEN nothing renders', () => {
    const { container } = render(<PlannerScheduleNotes timeLocked={false} error={null} scheduledOrderId={undefined} bayId="" startAt="" endAt="" pending={false} />)
    expect(container).toBeEmptyDOMElement()
  })
})
