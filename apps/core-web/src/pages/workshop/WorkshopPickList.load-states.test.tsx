import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import WorkshopPickList from './WorkshopPickList'

vi.mock('@/api/workshop')
vi.mock('@/features/saved-views/SaveCurrentViewButton', () => ({ SaveCurrentViewButton: () => null }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})
vi.mock('@/features/workshop/components/WorkshopOrderPickDrawer', () => ({ WorkshopOrderPickDrawer: () => null }))
vi.mock('@/features/workshop/components/PickQueueHeaderActions', () => ({ PickQueueHeaderActions: () => null }))
vi.mock('@/features/workshop/components/WorkshopPartRequestsPanel', () => ({ WorkshopPartRequestsPanel: () => null }))

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const refetch = vi.fn()
const emptyPage = { data: [], meta: { pageCount: 1 } }

function renderList(result: { data?: unknown; isError?: boolean }, path = '/workshop/pick-list') {
  mocked(workshopApi.useWorkshopPickList).mockReturnValue({ isLoading: false, isError: false, refetch, ...result })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <WorkshopPickList />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopPickList load states (AUT-4103)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
    mocked(workshopApi.useWorkshopPickShortages).mockReturnValue({ data: undefined })
    mocked(workshopApi.useConfirmPickBoxReturned).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  })
  afterEach(cleanup)

  it.each([
    ['de', 'Liste konnte nicht geladen werden', 'Erneut laden', /Alle Teile sind bereitgelegt|Keine Ergebnisse/],
    ['en', 'The list could not be loaded', 'Try again', /All parts are staged|No results/],
  ])('WHEN the list request fails (%s) THEN it says so, shows no empty text and reloads', async (language, message, retry, emptyText) => {
    await changeUiLanguage(language as 'de' | 'en')
    renderList({ isError: true })

    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.queryByText(emptyText)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['de', 'Alle Teile sind bereitgelegt'],
    ['en', 'All parts are staged'],
  ])('WHEN the queue is empty (%s) THEN it says all parts are staged, without an error', async (language, message) => {
    await changeUiLanguage(language as 'de' | 'en')
    renderList({ data: emptyPage })

    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('WHEN a search matches nothing THEN it does not claim that all parts are staged', () => {
    renderList({ data: emptyPage }, '/workshop/pick-list?search=NOPE')

    expect(screen.queryByText('Alle Teile sind bereitgelegt')).not.toBeInTheDocument()
    expect(screen.getByText(/NOPE/)).toBeInTheDocument()
  })
})
