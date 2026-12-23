import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import { accessForRole } from '@/access/test-access'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerCreateSheet, type PlannerCreatePrefill } from './PlannerCreateSheet'

vi.mock('@/api/workshop')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-wien' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: [{ id: 'site-wien', name: 'Wien Workshop' }] }) }))

const copy = deWorkshop.planner.createSheet

function renderSheet(prefill: PlannerCreatePrefill, baysLoading = false) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlannerCreateSheet
          open
          onOpenChange={vi.fn()}
          prefill={prefill}
          bays={baysLoading ? [] : [{ id: 'bay-wien', name: 'Bühne W1' }]}
          baysLoading={baysLoading}
          timezone="Europe/Vienna"
          openings={[]}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PlannerCreateSheet bay of another site (AUT-3823)', () => {
  beforeEach(() => {
    vi.mocked(workshopApi.useWorkshopPlannerRanges).mockImplementation((_ranges, combine) => combine([]))
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({
      data: { mechanics: [], bays: [] },
    } as unknown as ReturnType<typeof workshopApi.useWorkshopResources>)
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopOrder>)
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof workshopApi.useWorkshopSearch>)
    vi.mocked(workshopApi.useCreateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof workshopApi.useCreateWorkshopOrder>)
    vi.mocked(workshopApi.useAssignBoard).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof workshopApi.useAssignBoard>)
    vi.mocked(workshopApi.useUpdateWorkshopOrder).mockReturnValue({
      mutateAsync: vi.fn(),
    } as unknown as ReturnType<typeof workshopApi.useUpdateWorkshopOrder>)
  })

  afterEach(cleanup)

  it('WHEN the prefilled bay is not one of the active site THEN a hint names the site and the bay stays unchosen', () => {
    renderSheet({ bayId: 'bay-graz' })

    expect(screen.getByTestId('planner-unknown-bay')).toHaveTextContent('Wien Workshop')
    expect(screen.getByText(copy.selectBay)).toBeInTheDocument()
  })

  it('WHEN the prefilled bay belongs to the active site THEN it is selected without a hint', () => {
    renderSheet({ bayId: 'bay-wien' })

    expect(screen.queryByTestId('planner-unknown-bay')).not.toBeInTheDocument()
    expect(screen.queryByText(copy.selectBay)).not.toBeInTheDocument()
  })

  it('WHEN the bays are still loading THEN no hint shows yet', () => {
    renderSheet({ bayId: 'bay-graz' }, true)

    expect(screen.queryByTestId('planner-unknown-bay')).not.toBeInTheDocument()
  })
})
