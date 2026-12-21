import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { CreateInventoryItemInput } from '@/api/inventory'
import { AddItemDialog } from './AddItemDialog'

registerGermanUiForTests()

vi.mock('@/components/BrandCombobox', () => ({
  BrandCombobox: () => <div />,
}))

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.releasePointerCapture = () => undefined
  Element.prototype.scrollIntoView = () => undefined
}

async function fillAndOpen(onCreate: (input: CreateInventoryItemInput) => void) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <AddItemDialog onCreate={onCreate} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: /Artikel/ }))
  fireEvent.change(await screen.findByLabelText('Artikelnr. / Herstellernr.'), { target: { value: 'OIL-5W30' } })
  fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Motoröl 5W-30' } })
  fireEvent.change(screen.getByLabelText(/Einkaufspreis/), { target: { value: '4' } })
  fireEvent.change(screen.getByLabelText(/Verkaufspreis/), { target: { value: '9' } })
}

describe('AddItemDialog unit (AUT-1466)', () => {
  afterEach(cleanup)

  it('WHEN no unit is chosen THEN the item is created with pcs', async () => {
    const onCreate = vi.fn<(input: CreateInventoryItemInput) => void>()
    await fillAndOpen(onCreate)
    expect(screen.getByTestId('inventory-unit-select')).toHaveTextContent('Stück (Stk.)')
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ unit: 'pcs' })))
  })

  it('WHEN Liter is chosen THEN the item is created with unit l', async () => {
    const onCreate = vi.fn<(input: CreateInventoryItemInput) => void>()
    await fillAndOpen(onCreate)
    fireEvent.keyDown(screen.getByTestId('inventory-unit-select'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Liter (l)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ unit: 'l' })))
  })
})
