import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DocumentFactsBar } from './DocumentFactsBar'

afterEach(cleanup)

describe('DocumentFactsBar', () => {
  it('renders each fact as a term and a definition in one dl', () => {
    render(
      <DocumentFactsBar
        label="Fakten"
        facts={[
          { id: 'in', label: 'Im Haus seit', value: '12.12.2026, 08:15' },
          { id: 'pickup', label: 'Abholung zugesagt', value: '12.12.2026, 16:00', testId: 'pickup-fact' },
        ]}
      />,
    )
    const group = screen.getByRole('group', { name: 'Fakten' })
    expect(within(group).getAllByRole('term').map((el) => el.textContent)).toEqual(['Im Haus seit', 'Abholung zugesagt'])
    expect(within(group).getAllByRole('definition').map((el) => el.textContent)).toEqual(['12.12.2026, 08:15', '12.12.2026, 16:00'])
    expect(screen.getByTestId('pickup-fact')).toHaveTextContent('Abholung zugesagt12.12.2026, 16:00')
  })

  it('renders the optional action slot', () => {
    render(<DocumentFactsBar facts={[{ id: 'a', label: 'A', value: 'b' }]} action={<button type="button">Ändern</button>} />)
    expect(screen.getByRole('button', { name: 'Ändern' })).toBeInTheDocument()
  })

  describe('on a phone (AUT-4781)', () => {
    beforeEach(() => void vi.stubGlobal('innerWidth', 390))
    afterEach(() => void vi.unstubAllGlobals())
    const facts = [
      { id: 'customer', label: 'Kunde', value: 'Anna Muster', detail: 'anna@example.com', important: true },
      { id: 'due', label: 'Liefertermin', value: '12.12.2026' },
    ]
    const labels = () => screen.getAllByRole('term').map((el) => el.textContent)
    const change = <button type="button">Ändern</button>

    it('shows the important facts; the others, the details and the action open and close with one button', () => {
      render(<DocumentFactsBar facts={facts} action={change} />)
      expect(labels()).toEqual(['Kunde'])
      expect(screen.queryByText('anna@example.com')).toBeNull()
      const toggle = screen.getByRole('button')
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(labels()).toEqual(['Kunde', 'Liefertermin'])
      expect(screen.getByText('anna@example.com')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ändern' })).toBeInTheDocument()
      fireEvent.click(toggle)
      expect(labels()).toEqual(['Kunde'])
    })

    it('shows everything without a button while the facts are being changed', () => {
      render(<DocumentFactsBar facts={facts} action={change} expanded />)
      expect(labels()).toEqual(['Kunde', 'Liefertermin'])
      expect(screen.getAllByRole('button')).toHaveLength(1)
    })

    it('stays open after a change, so the button that opened the fields can take the focus back', () => {
      const { rerender } = render(<DocumentFactsBar facts={facts} action={change} expanded />)
      rerender(<DocumentFactsBar facts={facts} action={change} />)
      expect(screen.getByRole('button', { name: 'Ändern' })).toBeVisible()
      expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument()
    })

    it('keeps what is typed in a fact and in the action when the phone is turned', () => {
      const listeners = new Set<() => void>()
      const media = window.matchMedia('')
      vi.mocked(window.matchMedia).mockReturnValueOnce({ ...media, addEventListener: (_: string, run: unknown) => void listeners.add(run as () => void) })
      const turn = (width: number) => act(() => {
        vi.stubGlobal('innerWidth', width)
        listeners.forEach((run) => run())
      })
      const typed = [{ ...facts[0], value: <input aria-label="Termin" /> }, facts[1]]
      render(<DocumentFactsBar facts={typed} action={<input aria-label="Suche" />} />)
      fireEvent.change(screen.getByLabelText('Termin'), { target: { value: '12.13.' } })
      turn(844)
      expect(labels()).toEqual(['Kunde', 'Liefertermin'])
      expect(screen.getByLabelText('Termin')).toHaveValue('12.13.')
      fireEvent.change(screen.getByLabelText('Suche'), { target: { value: 'Muster' } })
      turn(390)
      expect(screen.getByLabelText('Suche')).not.toBeVisible()
      turn(844)
      expect(screen.getByLabelText('Suche')).toHaveValue('Muster')
    })

    it.each([
      ['every fact is important and has no detail', facts.map(({ id, label, value }) => ({ id, label, value, important: true }))],
      ['no fact is marked', facts.map(({ id, label, value }) => ({ id, label, value }))],
    ])('needs no button when %s', (_case, all) => {
      render(<DocumentFactsBar facts={all} />)
      expect(labels()).toEqual(['Kunde', 'Liefertermin'])
      expect(screen.queryByRole('button')).toBeNull()
    })
  })

  it('renders nothing without facts and action', () => {
    const { container } = render(<DocumentFactsBar facts={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
