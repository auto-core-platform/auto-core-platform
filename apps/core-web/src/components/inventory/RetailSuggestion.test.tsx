import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RetailSuggestion } from './RetailSuggestion'
import * as marginApi from '@/api/margin-rules'
import { deInventory } from '@/test/de-inventory'

vi.mock('@/api/margin-rules')

function mockSuggestion(data: { retail_price: number | null; rule_name: string | null } | undefined) {
  vi.mocked(marginApi.useRetailSuggestion).mockReturnValue({ data } as unknown as ReturnType<
    typeof marginApi.useRetailSuggestion
  >)
}

describe('RetailSuggestion', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('offers the rule price and applies it with one click', () => {
    mockSuggestion({ retail_price: 13.9, rule_name: 'Kleinteile' })
    const onApply = vi.fn()
    render(<RetailSuggestion costText="8,40" currentRetail={null} onApply={onApply} />)
    expect(screen.getByTestId('retail-suggestion')).toHaveTextContent('Kleinteile')
    fireEvent.click(screen.getByRole('button', { name: deInventory.retailSuggestion.apply }))
    expect(onApply).toHaveBeenCalledWith(13.9)
  })

  it.each([
    { name: 'no matching rule', data: { retail_price: null, rule_name: null }, costText: '8.4', currentRetail: null },
    {
      name: 'retail already equals the suggestion',
      data: { retail_price: 13.9, rule_name: 'K' },
      costText: '8.4',
      currentRetail: 13.9,
    },
    { name: 'empty cost', data: undefined, costText: '', currentRetail: null },
  ])('shows nothing: $name', ({ data, costText, currentRetail }) => {
    mockSuggestion(data)
    render(<RetailSuggestion costText={costText} currentRetail={currentRetail} onApply={vi.fn()} />)
    expect(screen.queryByTestId('retail-suggestion')).not.toBeInTheDocument()
  })
})
