import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { lineOptions, type LineHits } from './line-suggestion-options'
import { LineSuggestions } from './LineSuggestions'

const parts = [
  { id: 'b', catalogItemId: 'b', supplierPartNumber: '06J-115-561-B', description: 'Ölfilter', quantityOnHand: 25 },
  {
    id: 'c',
    catalogItemId: 'c',
    supplierPartNumber: '06J-115-403-C',
    description: 'Ölfilter',
    quantityOnHand: 0,
    supersededBy: { catalogItemId: 'b', supplierPartNumber: '06J-115-561-B', quantityOnHand: 25 },
  },
] as unknown as LineHits['parts']

describe('LineSuggestions with a superseded part (AUT-4058)', () => {
  afterEach(cleanup)

  it('WHEN an old number is searched THEN the current part is first and the old one says what replaced it', () => {
    render(
      <LineSuggestions
        id="list"
        text="06J-115-403-C"
        state="ready"
        options={lineOptions({ labor: [], parts, fees: [] }, '06J-115-403-C')}
        activeIndex={0}
        onPick={() => {}}
        onRetry={() => {}}
        onSearch={() => {}}
      />,
    )
    const [first, second] = screen.getAllByRole('option')
    expect(first.textContent).toContain('06J-115-561-B')
    expect(first.textContent).not.toContain('Ersetzt durch')
    expect(second.textContent).toContain('Ersetzt durch 06J-115-561-B · Bestand 25')
  })
})
