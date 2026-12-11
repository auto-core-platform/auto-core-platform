import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { StorageLocation } from '@/api/locations'
import { LocationTreeItem } from './location-tree-item'

registerGermanUiForTests()
afterEach(cleanup)

const shelf: StorageLocation = { id: 'shelf-1', name: 'Regal 1', code: 'R-1', type: 'shelf', is_active: true }
const root: StorageLocation = { id: 'wh-1', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', is_active: true, children: [shelf] }

describe('LocationTreeItem (AUT-2163)', () => {
  it('WHEN the member can manage THEN every row offers edit and delete', () => {
    render(<LocationTreeItem location={root} onDelete={vi.fn()} onEdit={vi.fn()} canManage />)
    expect(screen.getAllByRole('button', { name: /bearbeiten$/ })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: /löschen$/ })).toHaveLength(2)
  })

  it('WHEN the member cannot manage THEN no row has edit or delete', () => {
    render(<LocationTreeItem location={root} onDelete={vi.fn()} onEdit={vi.fn()} canManage={false} />)
    expect(screen.queryByRole('button', { name: /bearbeiten$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /löschen$/ })).toBeNull()
  })

  it('WHEN edit is clicked THEN the row location is passed on', () => {
    const onEdit = vi.fn()
    render(<LocationTreeItem location={shelf} onDelete={vi.fn()} onEdit={onEdit} canManage />)
    fireEvent.click(screen.getByRole('button', { name: /Regal 1 .* bearbeiten/ }))
    expect(onEdit).toHaveBeenCalledWith(shelf)
  })

  it('WHEN delete is clicked THEN an app dialog asks first and no browser confirm is used', () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const onDelete = vi.fn()
    render(<LocationTreeItem location={shelf} onDelete={onDelete} onEdit={vi.fn()} canManage />)
    fireEvent.click(screen.getByRole('button', { name: /Regal 1 .* löschen/ }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveTextContent(deSettings.storageLocations.deleteConfirm.replace('{{name}}', 'Regal 1'))
    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.deleteAction }))
    expect(onDelete).toHaveBeenCalledWith('shelf-1')
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('WHEN the app dialog is cancelled THEN nothing is deleted', () => {
    const onDelete = vi.fn()
    render(<LocationTreeItem location={shelf} onDelete={onDelete} onEdit={vi.fn()} canManage />)
    fireEvent.click(screen.getByRole('button', { name: /Regal 1 .* löschen/ }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.storageLocations.cancel }))
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('WHEN a location is inactive THEN it carries the Inaktiv badge', () => {
    render(<LocationTreeItem location={{ ...shelf, is_active: false }} onDelete={vi.fn()} onEdit={vi.fn()} canManage />)
    expect(screen.getByText(deSettings.storageLocations.inactive)).toBeVisible()
  })
})
