import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deInventory } from '@/test/de-inventory'
import { AddItemDialog } from './AddItemDialog'

vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/BrandCombobox', () => ({ BrandCombobox: () => null }))

const dialog = deInventory.addItemDialog

function openAndFill(values: { sku: string; name: string }) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AddItemDialog onCreate={onCreate} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: new RegExp(dialog.trigger) }))
  fireEvent.change(screen.getByLabelText(dialog.sku), { target: { value: values.sku } })
  fireEvent.change(screen.getByLabelText(dialog.name), { target: { value: values.name } })
  fireEvent.change(screen.getByLabelText(dialog.costPrice), { target: { value: '1' } })
  fireEvent.change(screen.getByLabelText(dialog.retailPrice), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: dialog.submit }))
}

const onCreate = vi.fn()

describe('AddItemDialog blank text fields (AUT-1463)', () => {
  afterEach(() => {
    cleanup()
    onCreate.mockReset()
  })

  it('shows field errors and keeps the dialog open for whitespace-only name and SKU', () => {
    openAndFill({ sku: '   ', name: '   ' })
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getAllByText(dialog.errors.required)).toHaveLength(2)
    expect(screen.getByLabelText(dialog.name).getAttribute('aria-invalid')).toBe('true')
  })

  it('submits trimmed values', () => {
    openAndFill({ sku: '  A-1 ', name: ' Filter ' })
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ sku: 'A-1', name: 'Filter' }))
  })

  it('limits SKU to 64 and name to 200 characters in the form (AUT-2417)', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <AddItemDialog onCreate={onCreate} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: new RegExp(dialog.trigger) }))
    expect(screen.getByLabelText(dialog.sku).getAttribute('maxlength')).toBe('64')
    expect(screen.getByLabelText(dialog.name).getAttribute('maxlength')).toBe('200')
  })
})
