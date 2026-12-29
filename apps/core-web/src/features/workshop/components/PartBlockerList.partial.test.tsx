import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { workshopKeys } from '@/api/workshop'
import type { PartBlockerLine } from '../part-blockers'
import { PartBlockerList } from './PartBlockerList'

const issuePart = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop-part-lines', () => ({
  useIssueWorkshopPartLine: () => ({ mutateAsync: issuePart, isPending: false }),
  useCancelWorkshopPartRequest: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUndoIssueWorkshopPartLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReturnStagedWorkshopPartLine: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('SALES') }
})

const partial: PartBlockerLine = {
  id: 'l1',
  itemNo: 'BP-1',
  description: 'Bremsbelag',
  qty: 3,
  stagedQty: 1,
  unit: 'pcs',
  catalogItemId: 'c1',
  partExecutionStatus: 'PENDING_PICK',
}

function renderList(line: PartBlockerLine) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(workshopKeys.detail('o1'), { id: 'o1', stagingToteCode: 'VIE-TOTE-12', tasks: [] })
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PartBlockerList orderId='o1' taskId='t1' lines={[line]} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('PartBlockerList partly staged line (AUT-4106)', () => {
  beforeEach(async () => {
    await registerGermanUiForTests()
    issuePart.mockReset().mockResolvedValue({})
  })
  afterEach(cleanup)

  it('WHEN 1 of 3 lies ready THEN the order names quantity and tote, issues it in one tap and keeps picking', async () => {
    renderList(partial)

    expect(screen.getByText('Teilweise bereit: BP-1 Bremsbelag × 3')).toBeInTheDocument()
    expect(screen.getByText('1 von 3 bereit in VIE-TOTE-12')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Kommissionieren' })).toBeInTheDocument()
    const button = await screen.findByRole('button', { name: '1 Stk. entnehmen: BP-1 Bremsbelag × 3' })
    expect(button).toHaveTextContent('1 Stk. entnehmen')
    expect(button.className).toContain('min-h-11')
    fireEvent.click(button)
    await waitFor(() => expect(issuePart).toHaveBeenCalledWith({ orderId: 'o1', taskId: 't1', lineItemId: 'l1' }))
  })

  it('WHEN nothing lies ready THEN only picking is offered', () => {
    renderList({ ...partial, stagedQty: 0 })

    expect(screen.getByText('Nicht kommissioniert: BP-1 Bremsbelag × 3')).toBeInTheDocument()
    expect(screen.queryByText(/bereit in/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /entnehmen/i })).not.toBeInTheDocument()
  })
})
