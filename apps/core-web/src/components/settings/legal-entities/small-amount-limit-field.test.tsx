import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { parseSmallAmountLimit } from './small-amount-limit'
import { SmallAmountLimitField } from './small-amount-limit-field'

describe('Own limit for sales without customer data (AUT-3368)', () => {
  it.each([
    ['AT', '', null],
    ['AT', '150,00', 150],
    ['AT', '400,00', 400],
    ['AT', '400,01', undefined],
    ['DE', '250,01', undefined],
    ['DE', '0', undefined],
  ] as const)('%s: "%s" is sent as %s', (country, text, sent) => {
    expect(parseSmallAmountLimit(text, country, 'de')).toBe(sent)
  })

  it('WHEN the limit is above the statutory one THEN the field says so', () => {
    render(<SmallAmountLimitField country="DE" value="300" onChange={vi.fn()} />)

    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('250')
  })
})
