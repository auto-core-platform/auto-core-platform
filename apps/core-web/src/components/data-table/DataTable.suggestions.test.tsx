import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSearchGroups, type SearchResultType } from '@/api/search'
import { DataTable } from './DataTable'

vi.mock('@/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/search')>()),
  fetchSearchGroups: vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function hit(type: SearchResultType, id: string, title: string, href: string) {
  return { type, id, title, subtitle: null, href, score: 0.3, fuzzy: true as const }
}

function mockHits(type: SearchResultType, results: ReturnType<typeof hit>[]) {
  vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
    yield { type, results }
  })
}

function Probe() {
  return <output data-testid="location">{useLocation().pathname}</output>
}

function renderEmptyList(suggestionType: SearchResultType, setGlobalFilter = vi.fn(), searchColumn?: string, term = 'Musterman') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/list']}>
        <DataTable
          columns={[{ accessorKey: 'name', header: 'Name' }]}
          data={[]}
          setColumnFilters={vi.fn()}
          sorting={[]}
          setSorting={vi.fn()}
          pagination={{ pageIndex: 0, pageSize: 10 }}
          setPagination={vi.fn()}
          columnFilters={searchColumn ? [{ id: searchColumn, value: term }] : []}
          globalFilter={searchColumn ? '' : term}
          searchColumn={searchColumn}
          setGlobalFilter={setGlobalFilter}
          suggestionType={suggestionType}
        />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return setGlobalFilter
}

describe('DataTable "Meinten Sie" (AUT-1249)', () => {
  it.each([
    ['customer', 'Max Mustermann', '/customers/c1'],
    ['vehicle', 'VW Golf', '/vehicles/v1'],
    ['part', 'Bremsscheibe', '/inventory/p1/ledger?sku=BS-1'],
    ['vendor', 'Mahle Parts Direct', '/vendors/s1'],
  ] as const)('%s: links the similar record in the empty state', async (type, title, href) => {
    mockHits(type, [hit(type, 'x1', title, href)])
    renderEmptyList(type)

    const link = await screen.findByRole('link', { name: title })
    expect(screen.getByTestId('list-suggestions')).toHaveTextContent('Meinten Sie:')
    expect(link).toHaveAttribute('href', href)
    expect(fetchSearchGroups).toHaveBeenCalledWith('Musterman', [type], expect.any(AbortSignal))
  })

  it('employee: a hit without a record page narrows the list instead', async () => {
    mockHits('employee', [hit('employee', 'e1', 'Max Mustermann', '/list')])
    const setGlobalFilter = renderEmptyList('employee')

    fireEvent.click(await screen.findByRole('button', { name: 'Max Mustermann' }))

    expect(setGlobalFilter).toHaveBeenCalledWith('Max Mustermann')
  })

  it('reads the term from the search column filter when the table has a searchColumn', async () => {
    mockHits('vendor', [hit('vendor', 's1', 'Mahle Parts Direct', '/vendors/s1')])
    renderEmptyList('vendor', vi.fn(), 'name')

    expect(await screen.findByRole('link', { name: 'Mahle Parts Direct' })).toBeInTheDocument()
    expect(fetchSearchGroups).toHaveBeenCalledWith('Musterman', ['vendor'], expect.any(AbortSignal))
  })

  it('sends at most 100 characters of a long paste to the search (AUT-4024)', async () => {
    mockHits('customer', [])
    renderEmptyList('customer', vi.fn(), undefined, 'a'.repeat(150))

    await vi.waitFor(() => expect(fetchSearchGroups).toHaveBeenCalled())
    expect(fetchSearchGroups).toHaveBeenCalledWith('a'.repeat(100), ['customer'], expect.any(AbortSignal))
  })

  it('leaves a deactivated vendor out of the suggestions (AUT-3716)', async () => {
    mockHits('vendor', [
      { ...hit('vendor', 's1', 'Altlieferant', '/vendors/s1'), inactive: true } as ReturnType<typeof hit>,
      hit('vendor', 's2', 'Mahle Parts Direct', '/vendors/s2'),
    ])
    renderEmptyList('vendor')

    expect(await screen.findByRole('link', { name: 'Mahle Parts Direct' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Altlieferant' })).toBeNull()
  })

  it('shows no suggestion block without hits', async () => {
    mockHits('customer', [])
    renderEmptyList('customer')

    expect(await screen.findByText('Keine Treffer für „Musterman“')).toBeInTheDocument()
    await vi.waitFor(() => expect(fetchSearchGroups).toHaveBeenCalled())
    expect(screen.queryByTestId('list-suggestions')).toBeNull()
  })

  it('shows no suggestion block when the suggestion request fails', async () => {
    vi.mocked(fetchSearchGroups).mockImplementation(async function* () {
      yield* []
      throw new Error('boom')
    })
    renderEmptyList('customer')

    expect(await screen.findByText('Keine Treffer für „Musterman“')).toBeInTheDocument()
    await vi.waitFor(() => expect(fetchSearchGroups).toHaveBeenCalled())
    expect(screen.queryByTestId('list-suggestions')).toBeNull()
  })
})
