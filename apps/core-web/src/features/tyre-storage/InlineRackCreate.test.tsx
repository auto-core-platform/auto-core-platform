import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import type { StorageLocation } from '@/api/locations'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InlineRackCreate, pickTyreHotel } from './InlineRackCreate'

const mocks = vi.hoisted(() => ({
  role: 'ADMIN',
  locations: [] as unknown[],
  createLocation: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(mocks.role as 'ADMIN') }
})
vi.mock('@/api/locations', () => ({
  useLocations: () => ({ data: mocks.locations }),
  useCreateLocation: () => ({ mutate: mocks.createLocation, isPending: false, isError: false }),
}))

registerGermanUiForTests()
afterEach(cleanup)
const a = deInventory.tyreStorage.actionDialog
const wh = (id: string, name: string, code = id): StorageLocation => ({ id, name, code, type: 'warehouse' })

describe('pickTyreHotel', () => {
  it.each([
    ['name with Tire', [wh('a', 'Hauptlager'), wh('b', 'Tire Hotel (Basement)')], 'b'],
    ['name with Reifen', [wh('a', 'Hauptlager'), wh('b', 'Reifenhotel')], 'b'],
    ['code with TYRE', [wh('a', 'Hauptlager'), wh('b', 'Keller', 'WH-TYRE')], 'b'],
    ['no match: first warehouse', [wh('a', 'Hauptlager'), wh('b', 'Ersatzteile')], 'a'],
  ])('%s', (_name, warehouses, expected) => {
    expect(pickTyreHotel(warehouses)?.id).toBe(expected)
  })

  it('returns nothing without warehouses', () => {
    expect(pickTyreHotel([])).toBeUndefined()
  })
})

describe('InlineRackCreate', () => {
  const renderIt = (onCreated = vi.fn()) => {
    render(<InlineRackCreate fallback={<a href="/settings/locations">fallback</a>} onCreated={onCreated} />)
    return onCreated
  }

  it('creates a customer_storage rack under the tyre hotel and reports the new id', () => {
    mocks.role = 'ADMIN'
    mocks.locations = [wh('wh-0', 'Hauptlager'), wh('wh-1', 'Tire Hotel (Basement)')]
    mocks.createLocation.mockImplementation((_data, opts) => opts.onSuccess({ id: 'rack-new' }))
    const onCreated = renderIt()
    fireEvent.click(screen.getByTestId('rack-create-open'))
    expect(screen.getByRole('button', { name: a.rackCreateSubmit })).toBeDisabled()
    expect(screen.getByText(a.rackNeedsFields)).toBeVisible()
    fireEvent.change(screen.getByLabelText(a.rackName), { target: { value: ' Reifenregal A ' } })
    fireEvent.change(screen.getByLabelText(a.rackCode), { target: { value: 'RL-A' } })
    fireEvent.click(screen.getByRole('button', { name: a.rackCreateSubmit }))
    expect(mocks.createLocation).toHaveBeenCalledWith(
      { name: 'Reifenregal A', code: 'RL-A', type: 'customer_storage', parentId: 'wh-1' }, expect.any(Object))
    expect(onCreated).toHaveBeenCalledWith('rack-new')
  })

  it('shows the fallback link when no warehouse exists', () => {
    mocks.role = 'ADMIN'
    mocks.locations = []
    renderIt()
    expect(screen.getByText('fallback')).toBeVisible()
    expect(screen.queryByTestId('rack-create-open')).toBeNull()
  })

  it('offers nothing without stock.location.manage (TECH)', () => {
    mocks.role = 'TECH'
    mocks.locations = [wh('wh-1', 'Tire Hotel')]
    renderIt()
    expect(screen.queryByTestId('rack-create-open')).toBeNull()
    expect(screen.queryByText('fallback')).toBeNull()
  })
})
