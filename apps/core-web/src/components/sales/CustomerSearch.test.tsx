import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerSearch } from './CustomerSearch'
import * as customersApi from '@/api/customers'
import * as lazyBundleModule from '@/lib/i18n/use-lazy-namespace-bundle-ready'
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

  it('does not steal focus when another field is already focused on mount', () => {
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <input aria-label="Other field" />
      </QueryClientProvider>,
    )

    const otherField = screen.getByLabelText('Other field')
    otherField.focus()
    expect(otherField).toHaveFocus()

    rerender(
      <QueryClientProvider client={queryClient}>
        <input aria-label="Other field" />
        <CustomerSearch value={null} onChange={vi.fn()} initialFocus />
      </QueryClientProvider>,
    )

    expect(otherField).toHaveFocus()
    expect(screen.getByRole('combobox')).not.toHaveFocus()
  })

  it('focuses the combobox on mount when focus is on the dialog container', () => {
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <div role="dialog" tabIndex={-1} />
      </QueryClientProvider>,
    )

    const dialog = screen.getByRole('dialog')
    dialog.focus()
    expect(dialog).toHaveFocus()

    rerender(
      <QueryClientProvider client={queryClient}>
        <div role="dialog" tabIndex={-1}>
          <CustomerSearch value={null} onChange={vi.fn()} initialFocus />
        </div>
      </QueryClientProvider>,
    )

    expect(screen.getByRole('combobox')).toHaveFocus()
  })

  it('holds dialog autofocus while loading and focuses the combobox once the namespace is ready', () => {
    const spy = vi.spyOn(lazyBundleModule, 'useLazyNamespaceBundleReady').mockReturnValue({
      status: 'loading',
      retry: vi.fn(),
    })

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} initialFocus />
      </QueryClientProvider>,
    )

    const placeholder = document.querySelector<HTMLElement>('[data-dialog-autofocus]')
    expect(placeholder).not.toBeNull()
    placeholder?.focus()
    expect(placeholder).toHaveFocus()

    spy.mockReturnValue({ status: 'ready', retry: vi.fn() })
    rerender(
      <QueryClientProvider client={queryClient}>
        <CustomerSearch value={null} onChange={vi.fn()} initialFocus />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('combobox')).toHaveFocus()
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
