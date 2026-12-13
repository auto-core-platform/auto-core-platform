import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrandTable } from './BrandTable'
import type { Brand } from '@/api/types'
import deSettings from '../../../../locales/de/settings.json'

const deleteBrand = vi.hoisted(() => vi.fn())
const access = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(access.role as never) }
})

const updateBrand = vi.hoisted(() => vi.fn())
vi.mock('@/api/brands', () => ({
  useDeleteBrand: () => ({ mutateAsync: deleteBrand, isPending: false }),
  useUpdateBrand: () => ({ mutateAsync: updateBrand, isPending: false }),
  useMergeBrand: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const brand = (overrides: Partial<Brand>): Brand => ({
  id: 1,
  name: 'Acme',
  isVehicleMake: true,
  isPartManufacturer: false,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const editLabel = (name: string) => deSettings.brands.table.editAria.replace('{{name}}', name)
const deleteLabel = (name: string) => deSettings.brands.table.deleteAria.replace('{{name}}', name)

describe('BrandTable row actions', () => {
  afterEach(() => {
    cleanup()
    access.role = 'ADMIN'
  })

  it('WHEN the member holds no brand write permission THEN no edit or delete button is rendered', () => {
    access.role = 'ACCOUNTING'
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    expect(screen.getByText('Acme')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: editLabel('Acme') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deleteLabel('Acme') })).not.toBeInTheDocument()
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

  it('does not delete when the dialog is cancelled', async () => {
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: deleteLabel('Acme') }))
    fireEvent.click(await screen.findByRole('button', { name: deSettings.brands.table.deleteCancel }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteBrand).not.toHaveBeenCalled()
  })
})

describe('BrandTable deactivate, merge and empty state (AUT-2150)', () => {
  const TABLE = deSettings.brands.table

  afterEach(() => {
    cleanup()
    updateBrand.mockReset()
  })

  it('WHEN an active brand is deactivated THEN it is saved as inactive', async () => {
    updateBrand.mockResolvedValue({})
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: TABLE.deactivateAria.replace('{{name}}', 'Acme') }))

    await waitFor(() => expect(updateBrand).toHaveBeenCalledWith({ id: 1, isActive: false }))
  })

  it('WHEN a brand is inactive THEN it carries the badge and offers activating', async () => {
    updateBrand.mockResolvedValue({})
    render(<BrandTable brands={[brand({ name: 'Acme', isActive: false })]} onEdit={vi.fn()} />)

    expect(screen.getByText(TABLE.inactiveBadge)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: TABLE.activateAria.replace('{{name}}', 'Acme') }))

    await waitFor(() => expect(updateBrand).toHaveBeenCalledWith({ id: 1, isActive: true }))
  })

  it('WHEN merge is chosen THEN the dialog opens and merging stays disabled until a target is picked', async () => {
    render(<BrandTable brands={[brand({ name: 'Skoda' })]} onEdit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: TABLE.mergeAria.replace('{{name}}', 'Skoda') }))

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.brands.merge.action })).toBeDisabled()
  })

  it('WHEN the filter leaves no brand THEN the empty message shows', () => {
    render(<BrandTable brands={[]} allBrands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    expect(screen.getByText(deSettings.brands.filters.empty)).toBeInTheDocument()
  })

  it('WHEN the member may not update brands THEN deactivate and merge are not offered', () => {
    access.role = 'ACCOUNTING'
    render(<BrandTable brands={[brand({ name: 'Acme' })]} onEdit={vi.fn()} />)

    expect(screen.queryByRole('button', { name: TABLE.deactivateAria.replace('{{name}}', 'Acme') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: TABLE.mergeAria.replace('{{name}}', 'Acme') })).not.toBeInTheDocument()
    access.role = 'ADMIN'
  })
})
