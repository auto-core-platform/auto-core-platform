import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

describe('BankTransactionFilterBar collapsed (AUT-2933)', () => {
  afterEach(cleanup)

  const today = new Date(2026, 11, 15)
  const toggle = () => screen.getByRole('button', { name: /^Filter( ?\(\d\))?$/ })

  it('hides period and dates until "Filter" is pressed', () => {
    render(<BankTransactionFilterBar {...base} collapsible today={today} />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: 'Vormonat' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('bank-active-filters')).not.toBeInTheDocument()

    fireEvent.click(toggle())
    expect(screen.getByRole('button', { name: 'Vormonat' })).toBeInTheDocument()
  })

  it('names the active period and account while closed', () => {
    render(
      <BankTransactionFilterBar
        {...base}
        collapsible
        today={today}
        hasFilters
        period={{ dateFrom: '2026-11-01', dateTo: '2026-11-30' }}
        accounts={['AT611904300234573201', 'AT022050302101023600']}
        account="AT022050302101023600"
        onAccountChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('bank-active-filters')).toHaveTextContent('Vormonat · AT02…3600')
    expect(toggle()).toHaveTextContent('(2)')
    expect(screen.getByRole('button', { name: 'Filter zurücksetzen' })).toBeInTheDocument()
  })

  it('names a custom range by its dates', () => {
    render(
      <BankTransactionFilterBar {...base} collapsible today={today} period={{ dateFrom: '2026-01-05', dateTo: '' }} />,
    )
    expect(screen.getByTestId('bank-active-filters')).toHaveTextContent('Von 05.01.2026')
  })

  it('opens by itself when the period is reversed, so the error shows', () => {
    render(
      <BankTransactionFilterBar
        {...base}
        collapsible
        today={today}
        periodReversed
        period={{ dateFrom: '2026-12-31', dateTo: '2026-01-01' }}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Bis liegt vor Von.')
  })
})
