import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deInventory from '../../../../../locales/de/inventory.json'
import MechanicTyreSearchPage from './MechanicTyreSearchPage'

const state = vi.hoisted(() => ({ hasMore: false }))
vi.mock('@/api/tyre-storage-search', () => ({
  useTyreSetSearch: () => ({
    data: {
      data: [{ id: 'a', number: 'TS-000042', season: 'WINTER', status: 'IN_STORAGE', vehiclePlate: 'W-TEST-1', locationCode: 'RACK-A', binLabel: 'M-13' }],
      hasMore: state.hasMore,
    },
    isError: false,
    refetch: vi.fn(),
  }),
}))

const search = deInventory.tyreStorage.floorSearch

describe('MechanicTyreSearchPage (AUT-4182)', () => {
  afterEach(cleanup)

  it.each([
    [true, 1],
    [false, 0],
  ])('WHEN hasMore is %s THEN the narrow-the-search hint shows %s times', async (hasMore, count) => {
    state.hasMore = hasMore
    render(<MechanicTyreSearchPage />, { wrapper: MemoryRouter })
    fireEvent.change(screen.getByLabelText(search.label), { target: { value: 'W-TEST' } })
    expect(await screen.findByRole('link', { name: /W-TEST-1/ })).toBeInTheDocument()
    expect(screen.queryAllByText(search.more)).toHaveLength(count)
  })
})
