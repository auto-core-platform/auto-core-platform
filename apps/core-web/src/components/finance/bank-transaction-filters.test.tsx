import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BankTransactionFilterBar } from './bank-transaction-filters'

registerGermanUiForTests()

const base = {
  search: '',
  onSearchChange: vi.fn(),
  period: { dateFrom: '', dateTo: '' },
  onPeriodChange: vi.fn(),
  hasFilters: false,
  onClear: vi.fn(),
}

describe('BankTransactionFilterBar account filter (AUT-2922)', () => {
  afterEach(cleanup)

  it('shows no account filter with a single account', () => {
    render(<BankTransactionFilterBar {...base} accounts={['AT611904300234573201']} onAccountChange={vi.fn()} />)
    expect(screen.queryByLabelText('Konto')).not.toBeInTheDocument()
  })

  it('shows the account filter with two accounts', () => {
    render(
      <BankTransactionFilterBar
        {...base}
        accounts={['AT611904300234573201', 'AT022050302101023600']}
        account="AT022050302101023600"
        onAccountChange={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Konto')).toHaveTextContent('AT02…3600')
  })
})
