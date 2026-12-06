import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { NoRackHint } from './NoRackHint'

registerGermanUiForTests()
afterEach(cleanup)
const a = deInventory.tyreStorage.actionDialog

describe('NoRackHint', () => {
  it('shows the reason and a link to Lagerorte when there is no rack', () => {
    render(<MemoryRouter><NoRackHint show /></MemoryRouter>)
    expect(screen.getByText(new RegExp(a.noRack))).toBeTruthy()
    expect(screen.getByRole('link', { name: a.noRackLink }).getAttribute('href')).toBe('/settings/locations')
  })

  it('renders nothing when racks exist', () => {
    render(<MemoryRouter><NoRackHint show={false} /></MemoryRouter>)
    expect(screen.queryByTestId('no-rack-hint')).toBeNull()
  })
})
