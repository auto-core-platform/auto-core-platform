import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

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

  it('renders nothing without facts and action', () => {
    const { container } = render(<DocumentFactsBar facts={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})
