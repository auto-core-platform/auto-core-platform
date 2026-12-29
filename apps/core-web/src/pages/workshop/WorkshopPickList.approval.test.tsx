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
import { deWorkshop } from '@/test/de-workshop'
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

const order = (id: string, approval: 'WAITING' | 'DECLINED' | null) => ({
  id,
  order_number: id,
  status: 'IN_PROGRESS',
  pick_stage: approval === 'DECLINED' ? 'RETURN' : null,
  pick_approval: approval,
  vehicle: { make: 'Skoda', model: 'Octavia', plate: 'W-1' },
  tasks: [],
})

describe('WorkshopPickList KVA state (AUT-3875)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await changeUiLanguage('de')
    mocked(locationsApi.useLocations).mockReturnValue({ data: [] })
    mocked(workshopApi.useWorkshopPickShortages).mockReturnValue({ data: undefined })
    mocked(workshopApi.useConfirmPickBoxReturned).mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mocked(partLinesApi.useCancelWorkshopPartRequest).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(partRequestsApi.useSetWorkshopPartPickExclusion).mockReturnValue({ mutateAsync: vi.fn() })
    mocked(partRequestsApi.useWorkshopPartRequests).mockReturnValue({ data: [], isError: false })
  })
  afterEach(cleanup)

  it('marks waiting and declined rows and offers the filter', () => {
    const data = [order('WO-1', 'WAITING'), order('WO-2', 'DECLINED'), order('WO-3', null)]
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

    expect(screen.getAllByText(deWorkshop.pick.queue.approval.waiting)).toHaveLength(1)
    expect(screen.getAllByText(deWorkshop.pick.queue.approval.declined)).toHaveLength(1)
    expect(screen.getByText(deWorkshop.pick.queue.stage.return)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(deWorkshop.pick.queue.columns.approval) })).toBeInTheDocument()
  })
})
