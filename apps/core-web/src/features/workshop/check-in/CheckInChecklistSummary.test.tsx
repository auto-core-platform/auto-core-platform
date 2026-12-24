// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CheckInChecklistSummary } from './CheckInChecklistSummary'

let items: Array<{ id: string; label_snapshot: string; passed: boolean | null; notes: string | null }> = []

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
  }),
}))
vi.mock('@/api/workshop-check-in', () => ({
  useWorkshopCheckIn: () => ({ data: { inspection_id: 'insp-1' } }),
  useWorkshopCheckInInspection: () => ({ data: { title: 'Annahme-Check', items } }),
}))

const row = (id: string, passed: boolean | null, notes: string | null = null) => ({
  id,
  label_snapshot: `Punkt ${id}`,
  passed,
  notes,
})

describe('CheckInChecklistSummary', () => {
  it('shows only the count when everything is OK, never the inconspicuous rows', () => {
    items = [row('1', true), row('2', true)]
    render(<CheckInChecklistSummary orderId="o1" />)
    expect(screen.getByTestId('check-in-checklist-summary-count')).toHaveTextContent('"ok":2,"total":2')
    expect(screen.queryByText('Punkt 1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('check-in-checklist-summary-defects')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('lists only the Mängel with their note', () => {
    items = [row('1', true), row('2', false, 'Riss'), row('3', true)]
    render(<CheckInChecklistSummary orderId="o1" />)
    const defects = screen.getByTestId('check-in-checklist-summary-defects')
    expect(defects).toHaveTextContent('Punkt 2 — Riss')
    expect(defects).not.toHaveTextContent('Punkt 1')
  })
  it('AUT-3918: lists the note of an OK item, as the signed PDF prints it', () => {
    items = [row('1', true, 'Wischer erneuert'), row('2', true)]
    render(<CheckInChecklistSummary orderId="o1" />)
    const listed = screen.getByTestId('check-in-checklist-summary-defects')
    expect(listed).toHaveTextContent('Punkt 1 — Wischer erneuert')
    expect(listed).not.toHaveTextContent('Punkt 2')
  })
})
