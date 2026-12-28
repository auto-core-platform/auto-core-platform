import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { PartPickStep } from './PartPickStep'

function renderStep(approval: 'WAITING' | 'DECLINED' | null) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(workshopOrderDetailQueryOptions('order-1').queryKey, { id: 'order-1', pick_approval: approval })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PartPickStep orderId='order-1' />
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
})
