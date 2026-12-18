import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import deSettings from '../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { StorageLocation } from '@/api/locations'
import { LocationTreeItem } from './location-tree-item'

registerGermanUiForTests()
afterEach(cleanup)

const shelf: StorageLocation = { id: 'shelf-1', name: 'Regal 1', code: 'R-1', type: 'shelf', is_active: true }
const root: StorageLocation = { id: 'wh-1', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', is_active: true, children: [shelf] }
const actions = (location: StorageLocation) => <span data-testid="row-actions">{location.name}</span>

describe('LocationTreeItem (AUT-2163)', () => {
  it('WHEN row actions are passed THEN every row renders them', () => {
    render(<LocationTreeItem location={root} renderActions={actions} />)
    expect(screen.getAllByTestId('row-actions').map(el => el.textContent)).toEqual(['Hauptlager', 'Regal 1'])
  })

  it('WHEN no row actions are passed (cannot manage) THEN rows are read-only', () => {
    render(<LocationTreeItem location={root} />)
    expect(screen.queryByTestId('row-actions')).toBeNull()
  })

  it('WHEN a location is inactive THEN it carries the Inaktiv badge', () => {
    render(<LocationTreeItem location={{ ...shelf, is_active: false }} />)
    expect(screen.getByText(deSettings.storageLocations.inactive)).toBeVisible()
  })

  it('AUT-2562: WHEN the name already contains the code THEN the code badge is left out', () => {
    render(<LocationTreeItem location={{ ...shelf, name: 'VIE-TOTE-01', code: 'VIE-TOTE-01', type: 'staging_tote' }} />)
    expect(screen.getAllByText('VIE-TOTE-01')).toHaveLength(1)
  })

  it('AUT-2562: WHEN the code is only part of another word in the name THEN the badge stays', () => {
    render(<LocationTreeItem location={{ ...shelf, name: 'Regal A12', code: 'A1' }} />)
    expect(screen.getByText('A1')).toBeVisible()
  })
})
