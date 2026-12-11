import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrandTable } from './BrandTable'
import type { Brand } from '@/api/types'
import { createHttpError } from '@/lib/error-utils'
import deSettings from '../../../../locales/de/settings.json'

const deleteBrand = vi.hoisted(() => vi.fn())

vi.mock('@/api/brands', () => ({
  useDeleteBrand: () => ({ mutateAsync: deleteBrand, isPending: false }),
}))

const brand = (overrides: Partial<Brand>): Brand => ({
  id: 1,
  name: 'Acme',
  isVehicleMake: true,
  isPartManufacturer: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const editLabel = (name: string) => deSettings.brands.table.editAria.replace('{{name}}', name)
const deleteLabel = (name: string) => deSettings.brands.table.deleteAria.replace('{{name}}', name)

describe('BrandTable row actions', () => {
  afterEach(() => {
    cleanup()
  })

  it('names the edit and delete icon buttons after the brand they act on', () => {
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    expect(screen.getByRole('button', { name: new RegExp(editLabel('Acme')) })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(deleteLabel('Acme')) })).toBeInTheDocument()
  })

  it('keeps the action names distinct for each row', () => {
    render(
      <BrandTable
        brands={[
          brand({ id: 1, name: 'Acme' }),
          brand({ id: 2, name: 'Bosch', isVehicleMake: false, isPartManufacturer: true }),
        ]}
        onEdit={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: editLabel('Bosch') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deleteLabel('Bosch') })).toBeInTheDocument()
  })

  it('opens the editor for the brand whose edit button was clicked', () => {
    const onEdit = vi.fn()
    const acme = brand({ name: 'Acme' })
    render(<BrandTable brands={[acme]} onEdit={onEdit} />)

    fireEvent.click(screen.getByRole('button', { name: new RegExp(editLabel('Acme')) }))

    expect(onEdit).toHaveBeenCalledWith(acme)
  })
})

describe('BrandTable delete dialog (AUT-2149)', () => {
  afterEach(() => {
    cleanup()
    deleteBrand.mockReset()
  })

  it('asks in an app dialog, not window.confirm, and deletes after confirming', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    deleteBrand.mockResolvedValue({})
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: deleteLabel('Acme') }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(deleteBrand).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: deSettings.brands.table.deleteAction }))

    await waitFor(() => expect(deleteBrand).toHaveBeenCalledWith(1))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('keeps the dialog open and says what blocks the delete', async () => {
    deleteBrand.mockRejectedValue(
      createHttpError('x', 409, { code: 'BRAND_IN_USE_CATALOG_ITEMS', brandName: 'Audi', count: '4' }),
    )
    render(<BrandTable brands={[brand({ name: 'Audi' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: deleteLabel('Audi') }))
    fireEvent.click(await screen.findByRole('button', { name: deSettings.brands.table.deleteAction }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Audi wird von 4 Teilen verwendet')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('does not delete when the dialog is cancelled', async () => {
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: deleteLabel('Acme') }))
    fireEvent.click(await screen.findByRole('button', { name: deSettings.brands.table.deleteCancel }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteBrand).not.toHaveBeenCalled()
  })
})
