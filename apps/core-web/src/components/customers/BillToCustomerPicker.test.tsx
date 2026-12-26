import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BillToCustomerPicker } from './BillToCustomerPicker'

const search = vi.hoisted(() => ({ input: '' }))
vi.mock('./use-customer-picker-search', () => ({
  useCustomerPickerSearch: () => ({
    input: search.input,
    setInput: vi.fn(),
    isLoading: false,
    customers: [{ id: 'any', type: 'COMPANY', company_name: 'Irgendwer KG' }],
  }),
}))

const labels = { none: 'none', search: 'search', loading: 'loading', empty: 'empty', clear: 'clear', ariaLabel: 'payer' }
const show = (clearable?: boolean) =>
  render(
    <BillToCustomerPicker
      value={{ id: 'ins', name: 'Versicherer AG' }}
      suggestions={[{ id: 'maker', name: 'Hersteller GmbH' }]}
      clearable={clearable}
      labels={labels}
      onChange={vi.fn()}
    />,
  )

describe('BillToCustomerPicker suggestions (AUT-4587)', () => {
  afterEach(() => {
    cleanup()
    search.input = ''
  })

  it('WHEN nothing is typed THEN only the suggested customers are offered', async () => {
    show()
    fireEvent.click(screen.getByRole('combobox'))
    expect(await screen.findByText('Hersteller GmbH')).toBeTruthy()
    expect(screen.queryByText('Irgendwer KG')).toBeNull()
  })

  it('WHEN a term is typed THEN the search results are offered', async () => {
    search.input = 'irg'
    show()
    fireEvent.click(screen.getByRole('combobox'))
    expect(await screen.findByText('Irgendwer KG')).toBeTruthy()
    expect(screen.queryByText('Hersteller GmbH')).toBeNull()
  })

  it('WHEN the value is not clearable THEN there is no clear button', () => {
    show(false)
    expect(screen.queryByRole('button', { name: 'clear' })).toBeNull()
  })
})
