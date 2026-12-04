import { act, cleanup, renderHook } from '@testing-library/react'
import type { SortingState } from '@tanstack/react-table'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'

const debounceMs = 100
const fallback: SortingState = [{ id: 'date', desc: true }]

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function table(initialSorting = fallback) {
  return renderHook(() => ({
    ...useDataTableQuery({ debounceMs, initialSorting }),
    navigate: useNavigate(),
    location: useLocation(),
  }), {
    wrapper: ({ children }) => <MemoryRouter initialEntries={['/sales/invoices']}>{children}</MemoryRouter>,
  }).result
}

async function flushUrl() {
  await act(() => vi.advanceTimersByTimeAsync(debounceMs))
}

it('probe 1: a fresh route starts with date descending', () => {
  expect(table().current.queryParams).toMatchObject({ sortField: 'date', sortDirection: 'desc' })
})

it('probe 5: URL and saved-view navigation preserve history and explicit sort', async () => {
  const result = table()
  await flushUrl()
  act(() => result.current.navigate('?sortField=date&sortDirection=asc&filter_status=FINALIZED'))
  await flushUrl()
  expect(result.current.queryParams).toMatchObject({
    sortField: 'date', sortDirection: 'asc', filters: [{ field: 'status', value: 'FINALIZED' }],
  })
  act(() => result.current.navigate(-1))
  await flushUrl()
  expect(result.current.queryParams).toMatchObject({ sortField: 'date', sortDirection: 'desc', filters: [] })
  act(() => result.current.navigate(1))
  await flushUrl()
  expect(new URLSearchParams(result.current.location.search).get('sortDirection')).toBe('asc')
})

it('probe 6: clearing a list without a default leaves its query and URL unsorted', async () => {
  const result = table([])
  act(() => result.current.setSorting([{ id: 'invoice_number', desc: false }]))
  await flushUrl()
  act(() => result.current.setSorting(() => []))
  await flushUrl()
  expect(result.current.queryParams.sortField).toBeUndefined()
  expect(new URLSearchParams(result.current.location.search).has('sortDirection')).toBe(false)
})
