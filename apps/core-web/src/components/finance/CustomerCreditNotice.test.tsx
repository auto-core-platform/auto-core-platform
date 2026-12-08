import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CustomerCreditNotice, parseCustomerCredit } from './CustomerCreditNotice'

describe('CustomerCreditNotice', () => {
  it.each([undefined, null, '', '0.00', '-5.00', 'abc'])('treats %s as no credit', (amount) => {
    expect(parseCustomerCredit(amount)).toBe(0)
    const { container } = render(<CustomerCreditNotice amount={amount} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('parses a positive decimal string', () => {
    expect(parseCustomerCredit('161.40')).toBe(161.4)
  })

  it('shows the amount when credit exists', async () => {
    render(<CustomerCreditNotice amount='161.40' />)
    expect((await screen.findByTestId('customer-credit-notice')).textContent).toContain('161,40')
  })
})
