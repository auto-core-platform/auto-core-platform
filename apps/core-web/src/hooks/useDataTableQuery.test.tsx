import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SortingState } from '@tanstack/react-table'
import { useState } from 'react'
import { createPath, MemoryRouter, parsePath, Router, useLocation, useNavigate, type Navigator, type To } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataTableQuery } from './useDataTableQuery'

const URL_DEBOUNCE_MS = 500

async function flushUrlDebounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(URL_DEBOUNCE_MS)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function HookHarness({ maxPageSize }: { maxPageSize?: number }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { queryParams, setGlobalFilter, setPagination } = useDataTableQuery({
    defaultPageSize: 10,
    maxPageSize,
    debounceMs: URL_DEBOUNCE_MS,
  })

  return (
    <div>
      <span data-testid="page">{queryParams.page}</span>
      <span data-testid="page-size">{queryParams.pageSize}</span>
      <span data-testid="search">{queryParams.search ?? ''}</span>
      <span data-testid="sort-field">{queryParams.sortField ?? ''}</span>
      <span data-testid="sort-direction">{queryParams.sortDirection ?? ''}</span>
      <span data-testid="filters">{queryParams.filters.map((filter) => `${filter.field}:${filter.value}`).join(',')}</span>
      <span data-testid="url-search">{location.search}</span>

      <button
        type="button"
        onClick={() => {
          navigate('/workshop/orders?search=Mustermann&filter_status=IN_PROGRESS')
        }}
      >
        Apply Favorite URL
      </button>
      <button type="button" onClick={() => setGlobalFilter('Gruber')}>
        Type Search
      </button>
      <button type="button" onClick={() => setPagination({ pageIndex: 0, pageSize: 50 })}>
        Choose 50 Rows
      </button>
      <button type="button" onClick={() => setPagination({ pageIndex: 0, pageSize: 10 })}>
        Choose 10 Rows
      </button>
    </div>
  )
}

function DefaultSortHarness({ initialSorting }: { initialSorting: SortingState }) {
  const { queryParams, setSorting } = useDataTableQuery({
    defaultPageSize: 10,
    debounceMs: URL_DEBOUNCE_MS,
    initialSorting,
  })

  return (
    <div>
      <span data-testid="sort-field">{queryParams.sortField ?? ''}</span>
      <span data-testid="sort-direction">{queryParams.sortDirection ?? ''}</span>
      <button type="button" onClick={() => setSorting([])}>
        Clear sort
      </button>
      <button type="button" onClick={() => setSorting([{ id: 'invoice_number', desc: true }])}>
        Sort number desc
      </button>
    </div>
  )
}

describe('useDataTableQuery', () => {
  it('reads table state from URL query params on first render', () => {
    render(
      <MemoryRouter
        initialEntries={[
          '/workshop/orders?page=2&pageSize=50&search=Gruber&sortField=createdAt&sortDirection=desc&filter_status=INVOICED',
        ]}
      >
        <HookHarness />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('page')).toHaveTextContent('2')
    expect(screen.getByTestId('page-size')).toHaveTextContent('50')
    expect(screen.getByTestId('search')).toHaveTextContent('Gruber')
    expect(screen.getByTestId('sort-field')).toHaveTextContent('createdAt')
    expect(screen.getByTestId('sort-direction')).toHaveTextContent('desc')
    expect(screen.getByTestId('filters')).toHaveTextContent('status:INVOICED')
  })

  it('clamps a page size in the URL to the cap of the list (AUT-807)', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/vehicles?pageSize=200']}>
        <HookHarness />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('page-size')).toHaveTextContent('100')
    unmount()

    render(
      <MemoryRouter initialEntries={['/vehicles?pageSize=200']}>
        <HookHarness maxPageSize={50} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('page-size')).toHaveTextContent('50')
  })

  it('syncs hook state when URL changes on the same route (saved view selection)', async () => {
    render(
      <MemoryRouter initialEntries={['/workshop/orders?search=Gruber&filter_status=INVOICED']}>
        <HookHarness />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('search')).toHaveTextContent('Gruber')
    expect(screen.getByTestId('filters')).toHaveTextContent('status:INVOICED')

    fireEvent.click(screen.getByRole('button', { name: 'Apply Favorite URL' }))

    await flushUrlDebounce()

    expect(screen.getByTestId('search')).toHaveTextContent('Mustermann')
    expect(screen.getByTestId('filters')).toHaveTextContent('status:IN_PROGRESS')
  })

  it('keeps user-entered search and writes it to URL query', async () => {
    render(
      <MemoryRouter initialEntries={['/workshop/orders']}>
        <HookHarness />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Type Search' }))

    await flushUrlDebounce()

    expect(screen.getByTestId('search')).toHaveTextContent('Gruber')
    expect(screen.getByTestId('url-search')).toHaveTextContent('search=Gruber')
  })

  it('writes a chosen page size to the URL, resets the page, and drops the size again at the default', async () => {
    render(
      <MemoryRouter initialEntries={['/workshop/orders?page=3']}>
        <HookHarness />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Choose 50 Rows' }))

    await flushUrlDebounce()

    expect(screen.getByTestId('page-size')).toHaveTextContent('50')
    expect(screen.getByTestId('url-search')).toHaveTextContent('pageSize=50')
    expect(screen.getByTestId('url-search')).not.toHaveTextContent('page=3')

    fireEvent.click(screen.getByRole('button', { name: 'Choose 10 Rows' }))

    await flushUrlDebounce()

    expect(screen.getByTestId('page-size')).toHaveTextContent('10')
    expect(screen.getByTestId('url-search')).not.toHaveTextContent('pageSize')
  })

  // AUT-1095: clearing a default desc sort used to be rewritten to that same desc sort.
  it('WHEN the list default is date descending and the user clears that sort THEN the sort becomes date ascending', () => {
    render(
      <MemoryRouter initialEntries={['/sales/invoices']}>
        <DefaultSortHarness initialSorting={[{ id: 'date', desc: true }]} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('sort-field')).toHaveTextContent('date')
    expect(screen.getByTestId('sort-direction')).toHaveTextContent('desc')

    fireEvent.click(screen.getByRole('button', { name: 'Clear sort' }))

    expect(screen.getByTestId('sort-field')).toHaveTextContent('date')
    expect(screen.getByTestId('sort-direction')).toHaveTextContent(/^asc$/)
  })

  it('WHEN the user clears a sort that is not the list default THEN the default sort comes back', async () => {
    render(
      <MemoryRouter initialEntries={['/sales/invoices']}>
        <DefaultSortHarness initialSorting={[{ id: 'date', desc: true }]} />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Sort number desc' }))
    await flushUrlDebounce()
    expect(screen.getByTestId('sort-field')).toHaveTextContent('invoice_number')
    expect(screen.getByTestId('sort-direction')).toHaveTextContent('desc')

    fireEvent.click(screen.getByRole('button', { name: 'Clear sort' }))
    await flushUrlDebounce()

    expect(screen.getByTestId('sort-field')).toHaveTextContent('date')
    expect(screen.getByTestId('sort-direction')).toHaveTextContent('desc')
  })

  it('WHEN a filter is chosen before the router has shown the table\'s own URL write THEN the filter stays and reaches the URL', async () => {
    let showNavigation: () => void = () => undefined
    /** A router that shows a navigation only on request, like a slow page does. */
    function SlowRouter({ children }: { children: React.ReactNode }) {
      const [location, setLocation] = useState('/finance/credit-notes?filter_status=VOID')
      const go = (to: To) => {
        showNavigation = () => setLocation(typeof to === 'string' ? to : createPath(to))
      }
      const [navigator] = useState<Navigator>(() => ({
        createHref: (to) => (typeof to === 'string' ? to : createPath(to)),
        go: () => undefined,
        push: go,
        replace: go,
      }))
      return (
        <Router location={parsePath(location)} navigator={navigator}>
          {children}
        </Router>
      )
    }
    function StatusHarness() {
      const { queryParams, setColumnFilters } = useDataTableQuery({
        debounceMs: URL_DEBOUNCE_MS,
        initialSorting: [{ id: 'date', desc: true }],
      })
      return (
        <>
          <span data-testid="filters">{queryParams.filters.map((filter) => filter.value).join(',')}</span>
          <span data-testid="url-search">{useLocation().search}</span>
          <button type="button" onClick={() => setColumnFilters([{ id: 'status', value: 'DRAFT' }])}>
            Draft
          </button>
        </>
      )
    }
    render(
      <SlowRouter>
        <StatusHarness />
      </SlowRouter>,
    )
    // The table adds its default sort to the URL.
    await flushUrlDebounce()
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    act(() => showNavigation())
    expect(screen.getByTestId('url-search')).toHaveTextContent('sortField=date&sortDirection=desc&filter_status=VOID')
    expect(screen.getByTestId('filters')).toHaveTextContent('DRAFT')

    await flushUrlDebounce()
    act(() => showNavigation())
    expect(screen.getByTestId('url-search')).toHaveTextContent('filter_status=DRAFT')
    expect(screen.getByTestId('filters')).toHaveTextContent('DRAFT')
  })
})
