import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { PartPickStep } from './PartPickStep'

const auth = vi.hoisted(() => ({ role: 'TECH' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('./WorkshopOrderPickDrawer', () => ({
  WorkshopOrderPickDrawer: ({ open, orderId, successorCommandsOnPage }: { open: boolean; orderId: string; successorCommandsOnPage?: boolean }) =>
    open ? <div role='dialog' data-commands-on-page={successorCommandsOnPage}>{orderId}</div> : null,
}))

function renderStep(approval: 'WAITING' | 'DECLINED' | null, inLine = false, status = 'IN_PROGRESS') {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(workshopOrderDetailQueryOptions('order-1').queryKey, { id: 'order-1', status, pick_approval: approval })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PartPickStep orderId='order-1' inLine={inLine} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const pickLink = () => screen.queryByRole('link', { name: deWorkshop.partBlockers.pick })

describe('PartPickStep (AUT-3875)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('keeps "Kommissionieren" with a hint while the KVA waits for approval', () => {
    renderStep('WAITING')

    expect(screen.getByText(deWorkshop.pick.queue.approval.waiting)).toBeInTheDocument()
    expect(pickLink()).toBeInTheDocument()
  })

  it('removes "Kommissionieren" for a declined KVA and says why', () => {
    renderStep('DECLINED')

    expect(screen.getByText(deWorkshop.pick.queue.approval.declined)).toBeInTheDocument()
    expect(pickLink()).not.toBeInTheDocument()
  })

  it('shows only the link without a KVA', () => {
    renderStep(null)

    expect(pickLink()).toBeInTheDocument()
    expect(screen.queryByText(deWorkshop.pick.queue.approval.waiting)).not.toBeInTheDocument()
  })

  it('picks from the line of the part without leaving the order', () => {
    auth.role = 'SALES'
    renderStep(null, true)
    expect(pickLink()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.partBlockers.pick }))
    expect(screen.getByRole('dialog')).toHaveTextContent('order-1')
  })

  it('leaves the successor commands to the order page, so Cmd+K lists them once (AUT-4058)', () => {
    auth.role = 'SALES'
    renderStep(null, true)

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.partBlockers.pick }))
    expect(screen.getByRole('dialog')).toHaveAttribute('data-commands-on-page', 'true')
  })

  it('offers no picking on the line of a finished order (AUT-4827)', () => {
    auth.role = 'SALES'
    renderStep(null, true, 'COMPLETED')
    expect(screen.queryByRole('button', { name: deWorkshop.partBlockers.pick })).not.toBeInTheDocument()
  })

  it('offers no picking on the line without the right to it', () => {
    auth.role = 'ACCOUNTING'
    renderStep(null, true)
    expect(screen.queryByRole('button', { name: deWorkshop.partBlockers.pick })).not.toBeInTheDocument()
  })
})
