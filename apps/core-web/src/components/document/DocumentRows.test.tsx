import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DocumentRow, DocumentRows } from './DocumentRows'

afterEach(cleanup)

describe('DocumentRows', () => {
  it('is one named card with a line per subject: title, what is known and its button', () => {
    render(
      <DocumentRows label="Reifen und Bremsen">
        <DocumentRow title="Reifen" info="Noch nicht erfasst" action={<button type="button">Erfassen</button>} testId="tyres" />
        <DocumentRow title="Bremsen" testId="brakes">
          <p>Messwerte</p>
        </DocumentRow>
      </DocumentRows>,
    )
    const card = within(screen.getByRole('region', { name: 'Reifen und Bremsen' }))
    expect(card.getAllByRole('heading', { level: 2 }).map((title) => title.textContent)).toEqual(['Reifen', 'Bremsen'])
    const tyres = within(card.getByTestId('tyres'))
    expect(tyres.getByText('Noch nicht erfasst')).toBeInTheDocument()
    expect(tyres.getByRole('button', { name: 'Erfassen' })).toBeInTheDocument()
    expect(within(card.getByTestId('brakes')).getByText('Messwerte')).toBeInTheDocument()
  })
})
