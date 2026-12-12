import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerSearch } from './CustomerSearch'
import * as customersApi from '@/api/customers'
import { deCustomers } from '@/test/de-customers'
import { deVehicleStock } from '@/test/de-vehicleStock'

vi.mock('@/api/customers')

describe('CustomerSearch', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [] },
      isLoading: false,
    } as unknown as ReturnType<typeof customersApi.useCustomers>)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows the translated select placeholder on the combobox', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.queryByText('search.selectPlaceholder')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveTextContent(deCustomers.search.selectPlaceholder)
  })

  it('focuses the combobox on mount and marks it as dialog autofocus target when initialFocus is set', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} initialFocus />
      </QueryClientProvider>,
    )

    const combobox = screen.getByRole('combobox')
    expect(combobox).toHaveFocus()
    expect(combobox).toHaveAttribute('data-dialog-autofocus')
  })

  it('opens the search with the typed character when a key is pressed on the trigger', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} />
      </QueryClientProvider>,
    )

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'A' })

    expect(screen.getByPlaceholderText(deCustomers.search.searchPlaceholder)).toHaveValue('A')
  })

  it('does not take the focus by default', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('combobox')).not.toHaveFocus()
    expect(screen.getByRole('combobox')).not.toHaveAttribute('data-dialog-autofocus')
  })

  it('names the combobox "<label> <button text>" when labelledBy points at a visible label', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <span id="buyer-label">{deVehicleStock.sale.buyer}</span>
        <CustomerSearch value={null} onChange={vi.fn()} labelledBy="buyer-label" />
      </QueryClientProvider>,
    )

    const combobox = screen.getByRole('combobox', { name: deVehicleStock.sale.buyer })
    // jsdom's accname library drops name-from-content for role=combobox, so the full
    // name "Käufer Kunde wählen…" is only assertable in a browser (Chromium + axe verify it).
    // The self-reference in aria-labelledby is what makes browsers include the button text.
    expect(combobox).toHaveAttribute('aria-labelledby', `buyer-label ${combobox.id}`)
    expect(combobox).toHaveTextContent(deCustomers.search.selectPlaceholder)
  })

  it('leaves the combobox DOM unchanged when no labelledBy is given', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} />
      </QueryClientProvider>,
    )

    const combobox = screen.getByRole('combobox')
    expect(combobox).not.toHaveAttribute('aria-labelledby')
    expect(combobox).not.toHaveAttribute('id')
  })
})
