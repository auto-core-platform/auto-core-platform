import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { WorkshopOrder } from '@/api/types'
import { OrderEstimatePanel } from './OrderAdvisorPanels'

const card = vi.fn((_props: { customer?: { id?: string; block_level?: string | null } | null }) => null)
vi.mock('@/components/workshop/WorkshopEstimateCard', () => ({
  WorkshopEstimateCard: (props: Parameters<typeof card>[0]) => card(props),
}))
vi.mock('@/components/workshop/VehicleHolderHint', () => ({ VehicleHolderHint: () => null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/features/workshop/workshop-estimate-permissions', () => ({ canManageWorkshopEstimates: () => true }))
vi.mock('@/features/workshop/use-extra-work-warning', () => ({ useExtraWorkWarning: () => undefined }))

describe('estimate card of an order the leasing company approves (AUT-4588)', () => {
  it('sends to the leasing company and keeps the block of the driver', () => {
    const order = {
      id: 'o1',
      status: 'IN_PROGRESS',
      approver_kind: 'PAYER',
      customer: { id: 'driver', block_level: 'ALL' },
      bill_to_customer: { id: 'leasing', block_level: 'NONE' },
    } as unknown as WorkshopOrder

    render(<OrderEstimatePanel order={order} isLocked={false} />)

    expect(card).toHaveBeenCalledWith(
      expect.objectContaining({ customer: expect.objectContaining({ id: 'leasing', block_level: 'ALL' }) }),
    )
  })
})
