import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
const QUESTION = 'Eingaben verwerfen?'
const SLOT: PlannerCreatePrefill = {
  bayId: 'bay-1',
  scheduledStartAt: '2026-12-07T07:00:00.000Z',
  scheduledEndAt: '2026-12-07T08:00:00.000Z',
}

function renderSheet(prefill: PlannerCreatePrefill | null) {
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlannerCreateSheet
          open
          onOpenChange={onOpenChange}
          prefill={prefill}
          bays={[{ id: 'bay-1', name: 'Bühne 1' }]}
          timezone="Europe/Vienna"
          openings={[]}
          holidays={[]}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { onOpenChange }
}

const issue = () => screen.getByLabelText(copy.reportedIssue)
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
/** Radix listens for the outside pointer one tick after the sheet opened. */
const clickOutside = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  const overlay = document.querySelector('.fixed.inset-0')!
  fireEvent.pointerDown(overlay)
  fireEvent.click(overlay)
}

describe('PlannerCreateSheet discard question (AUT-4127)', () => {
  beforeEach(() => {
    const idle = { data: undefined, isLoading: false, isPending: false, mutateAsync: vi.fn() }
    // The automatic mock returns no query key, and a query without a key renders without end.
    vi.mocked(workshopApi.workshopKeys.planner).mockImplementation((from, to) => ['workshop', 'planner', from, to] as never)
    vi.mocked(workshopApi.useWorkshopResources).mockReturnValue({ data: { mechanics: [], bays: [] } } as never)
    for (const hook of [
      workshopApi.useWorkshopOrder,
      workshopApi.useWorkshopSearch,
      workshopApi.useCreateWorkshopOrder,
      workshopApi.useAssignBoard,
      workshopApi.useUpdateWorkshopOrder,
      workshopApi.usePayerProposal,
    ]) {
      vi.mocked(hook as () => unknown).mockReturnValue(idle)
    }
  })

  afterEach(cleanup)

  it.each([
    ['nothing is filled in', null],
    ['only bay and time are prefilled', SLOT],
    ['a link prefilled the reported problem', { ...SLOT, reportedProblem: 'Bremse' }],
  ])('WHEN %s THEN Escape closes without a question', async (_case, prefill) => {
    const { onOpenChange } = renderSheet(prefill)

    escape()

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument()
  })

  it.each([
    ['Escape', escape],
    ['a click outside', clickOutside],
    ['the close button', () => fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))],
  ])('WHEN input exists and %s is used THEN it asks and "Weiter bearbeiten" keeps the input', async (_way, close) => {
    const { onOpenChange } = renderSheet(SLOT)
    type(issue(), 'Klappert vorne')

    await close()

    expect(await screen.findByRole('alertdialog', { name: QUESTION })).toBeInTheDocument()
    const keep = screen.getByRole('button', { name: 'Weiter bearbeiten' })
    expect(keep).toHaveFocus()
    fireEvent.click(keep)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(issue()).toHaveValue('Klappert vorne')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('WHEN only the search text is typed and the user discards THEN the sheet closes', async () => {
    const { onOpenChange } = renderSheet(null)
    type(screen.getByLabelText(copy.searchLabel, { exact: false }), 'W-12')

    escape()
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('WHEN a duration is picked by hand THEN closing asks', async () => {
    const { onOpenChange } = renderSheet(SLOT)
    fireEvent.click(screen.getByRole('button', { name: copy.durationMinutes.replace('{{minutes}}', '30') }))

    escape()

    expect(await screen.findByRole('alertdialog', { name: QUESTION })).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
