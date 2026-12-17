import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { StorageLocation } from '@/api/locations'
import { LocationEditDialog, selectableParents } from './location-edit-dialog'

const mutateAsync = vi.fn()
vi.mock('@/api/locations', () => ({
  useUpdateLocation: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  mutateAsync.mockReset()
})

const shelf: StorageLocation = { id: 'shelf-1', name: 'Regal 1', code: 'R-1', type: 'shelf', parent_id: 'wh-1', is_active: true }
const bin: StorageLocation = { id: 'bin-1', name: 'Fach 1', code: 'F-1', type: 'bin', parent_id: 'shelf-1', is_active: true }
const tree: StorageLocation[] = [
  { id: 'wh-1', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', is_active: true, children: [shelf, { ...bin }] },
  { id: 'wh-2', name: 'Zweitlager', code: 'WH-2', type: 'warehouse', is_active: true, children: [] },
  { id: 'wh-3', name: 'Altlager', code: 'WH-3', type: 'warehouse', is_active: false, children: [] },
]

describe('selectableParents (AUT-2163)', () => {
  it('offers only active locations of an allowed parent type, never the location itself', () => {
    expect(selectableParents(shelf, tree).map(l => l.id)).toEqual(['wh-1', 'wh-2'])
    expect(selectableParents(bin, tree).map(l => l.id)).toEqual(['wh-1', 'shelf-1', 'wh-2'])
    expect(selectableParents(tree[0], tree)).toEqual([])
  })
})

describe('LocationEditDialog (AUT-2163)', () => {
  it('WHEN name, code and active are changed and saved THEN PATCH data carries them', async () => {
    mutateAsync.mockResolvedValue({})
    const onClose = vi.fn()
    render(<LocationEditDialog location={shelf} tree={tree} onClose={onClose} />)
    expect(screen.getByRole('dialog', { name: deSettings.storageLocations.edit.title })).toBeVisible()

    fireEvent.change(screen.getByLabelText(deSettings.storageLocations.form.name), { target: { value: 'Regal 1 (neu)' } })
    fireEvent.change(screen.getByLabelText(deSettings.storageLocations.form.code), { target: { value: 'R-9' } })
    fireEvent.click(screen.getByRole('checkbox', { name: deSettings.storageLocations.edit.active }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.edit.save }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith({
      id: 'shelf-1', name: 'Regal 1 (neu)', code: 'R-9', isActive: false,
    })
  })

  it('WHEN only the name changes under an inactive parent THEN parentId is not sent', async () => {
    mutateAsync.mockResolvedValue({})
    const child: StorageLocation = { ...shelf, parent_id: 'wh-3' }
    render(<LocationEditDialog location={child} tree={tree} onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(deSettings.storageLocations.form.name), { target: { value: 'Regal neu' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.edit.save }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'shelf-1', name: 'Regal neu', code: 'R-1', isActive: true })
  })

  it('WHEN no location is selected THEN no dialog renders', () => {
    render(<LocationEditDialog location={null} tree={tree} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('LocationEditDialog stock hint (AUT-2555)', () => {
  const stocked: StorageLocation = { ...bin, _count: { children: 0, stocks: 2, countableStocks: 2 } }

  it('WHEN a bin with stock is set inactive THEN the hint shows and saving still works', async () => {
    mutateAsync.mockResolvedValue({})
    const onClose = vi.fn()
    render(<LocationEditDialog location={stocked} tree={tree} onClose={onClose} />)
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(screen.getByRole('checkbox', { name: deSettings.storageLocations.edit.active }))
    expect(screen.getByRole('status')).toHaveTextContent('Im Fach liegt noch Bestand (2 Positionen).')

    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.edit.save }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'bin-1', isActive: false }))
  })

  it('WHEN an empty bin is set inactive THEN no hint shows', () => {
    render(<LocationEditDialog location={bin} tree={tree} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('checkbox', { name: deSettings.storageLocations.edit.active }))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
