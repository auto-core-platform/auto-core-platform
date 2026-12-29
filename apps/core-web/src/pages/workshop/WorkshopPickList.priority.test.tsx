import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as locationsApi from '@/api/locations'
import * as workshopApi from '@/api/workshop'
import * as partRequestsApi from '@/api/workshop-part-requests'
import * as partLinesApi from '@/api/workshop-part-lines'
import { SavedViewsProvider } from '@/features/saved-views/SavedViewsProvider'
import { changeUiLanguage } from '@/lib/i18n'
import WorkshopPickList from './WorkshopPickList'

vi.mock('@/api/locations')
vi.mock('@/api/workshop')
vi.mock('@/api/workshop-part-requests')
vi.mock('@/api/workshop-part-lines')
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})
vi.mock('@/features/workshop/components/WorkshopOrderPickDrawer', () => ({ WorkshopOrderPickDrawer: () => null }))
vi.mock('@/features/workshop/components/PickQueueHeaderActions', () => ({
  PickQueueHeaderActions: () => null,
  PART_REQUESTS_SECTION_ID: 'part-requests',
}))

const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>

const order = (id: string, priority: 'URGENT' | 'NORMAL' | null) => ({
  id,
  order_number: id,
  status: 'IN_PROGRESS',
  priority,
  vehicle: { make: 'Skoda', model: 'Octavia', plate: 'W-1' },
  tasks: [],
})

function renderQueue(data: unknown[]) {
  mocked(workshopApi.useWorkshopPickList).mockReturnValue({ data: { data, meta: { pageCount: 1 } }, isLoading: false })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SavedViewsProvider userKey='test-user' tenantId='tenant-1'>
          <WorkshopPickList />
        </SavedViewsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('WorkshopPickList priority (AUT-4087)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocked(locationsApi.useLocations).mockReturnValue({ data: [] })
    mocked(workshopApi.useWorkshopPickShortages).mockReturnValue({ data: undefined })
    mocked(workshopApi.useConfirmPickBoxReturned).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(partLinesApi.useCancelWorkshopPartRequest).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(partRequestsApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(partRequestsApi.useWorkshopPartRequests).mockReturnValue({ data: [], isError: false })
  })
  afterEach(cleanup)

  it.each([
    ['de', 'Dringend', 'Priorität'],
    ['en', 'Urgent', 'Priority'],
  ] as const)('marks only the urgent row and offers the priority filter (%s)', async (language, badge, filter) => {
    await changeUiLanguage(language)

    renderQueue([order('WO-1', 'URGENT'), order('WO-2', 'NORMAL'), order('WO-3', null)])

    expect(screen.getAllByText(badge)).toHaveLength(1)
    expect(screen.getByRole('button', { name: new RegExp(filter) })).toBeInTheDocument()
  })
})
