import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as privacyApi from '@/api/customer-privacy-declarations'
import { useEstimatePrivacyAlongside } from './EstimatePrivacyAlongside'

vi.mock('@/api/customer-privacy-declarations')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const LE_A = 'le-a'
const LE_B = 'le-b'
const VERSION = { templateVersionId: 't1', versionNumber: 1, noticeTextVersion: 'v1' }
const controller = (id: string, over: Record<string, unknown> = {}) => ({
  controllerLegalEntityId: id,
  controllerName: id,
  customerType: 'PRIVATE',
  currentVersion: VERSION,
  newVersionOpen: false,
  receipts: [],
  requests: [],
  ...over,
})

const create = vi.fn().mockResolvedValue({})

function mockDeclarations(controllers: unknown[]) {
  vi.mocked(privacyApi.usePrivacyDeclarations).mockReturnValue({ data: controllers } as never)
  vi.mocked(privacyApi.usePrivacyCommand).mockReturnValue({ mutateAsync: create } as never)
}

describe('useEstimatePrivacyAlongside (AUT-2736)', () => {
  beforeEach(() => {
    create.mockClear()
  })

  it('offers the declaration of the estimate seller, not of another company of the customer', () => {
    mockDeclarations([controller(LE_A, { receipts: [{ id: 'r' }], newVersionOpen: false }), controller(LE_B)])
    // LE_A signed already, LE_B did not: the estimate belongs to LE_A, so nothing is offered.
    expect(renderHook(() => useEstimatePrivacyAlongside('c1', 'o1', LE_A, true)).result.current.offered).toBeNull()
    expect(renderHook(() => useEstimatePrivacyAlongside('c1', 'o1', LE_B, true)).result.current.offered?.controllerLegalEntityId).toBe(LE_B)
  })

  it('offers nothing when the seller is unknown or not among the customer controllers', () => {
    mockDeclarations([controller(LE_A)])
    expect(renderHook(() => useEstimatePrivacyAlongside('c1', 'o1', null, true)).result.current.offered).toBeNull()
    expect(renderHook(() => useEstimatePrivacyAlongside('c1', 'o1', 'le-other', true)).result.current.offered).toBeNull()
  })

  it('creates the second request for the seller controller with the same tablet, only when checked', async () => {
    mockDeclarations([controller(LE_A), controller(LE_B)])
    const { result, rerender } = renderHook(() => useEstimatePrivacyAlongside('c1', 'o1', LE_B, true))
    await result.current.sendAlong('tablet-1')
    expect(create).not.toHaveBeenCalled()
    result.current.setChecked(true)
    rerender()
    await result.current.sendAlong('tablet-1')
    expect(create).toHaveBeenCalledWith({
      type: 'create',
      customerId: 'c1',
      body: { controllerLegalEntityId: LE_B, channel: 'TABLET', clientId: 'tablet-1', workshopOrderId: 'o1' },
    })
  })
})
