import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerReceivablesCredit } from './CustomerCreditNotice'

const summary = vi.fn()
let allowed = true

vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/lib/receivables-access', () => ({ canReadReceivables: () => allowed }))
vi.mock('@/api/receivables', () => ({
  useCustomerReceivablesSummary: (...args: unknown[]) => summary(...args),
}))

describe('CustomerReceivablesCredit', () => {
  beforeEach(() => {
    summary.mockReset()
    allowed = true
  })

  it('shows the credit of the receivables summary', async () => {
    summary.mockReturnValue({ data: { customerCredit: '161.40' } })
    render(<CustomerReceivablesCredit customerId='c1' />)
    expect((await screen.findByTestId('customer-credit-notice')).textContent).toContain('161,40')
    expect(summary).toHaveBeenCalledWith('c1', true)
  })

  it('does not request the summary without the receivables permission and shows nothing', () => {
    allowed = false
    summary.mockReturnValue({ data: undefined })
    render(<CustomerReceivablesCredit customerId='c1' />)
    expect(summary).toHaveBeenCalledWith('c1', false)
    expect(screen.queryByTestId('customer-credit-notice')).toBeNull()
  })
})
