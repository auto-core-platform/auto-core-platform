import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deVehicleStock } from '@/test/de-vehicleStock'
import { registerGermanUiForTests } from '@/test/german-ui'
import { useReceiveWithStockDiff } from './useReceiveWithStockDiff'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ missing: false, receive: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }))

vi.mock('@/api/vehicle-stock', () => ({ useReceiveVehiclePurchase: () => ({ mutateAsync: mocks.receive }) }))
vi.mock('./use-signed-copy-missing', () => ({ useSignedCopyMissing: () => mocks.missing }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: mocks.success, warning: mocks.warning, error: mocks.error } }))

async function receive(signedCopyMissing: boolean) {
  mocks.missing = signedCopyMissing
  const { result } = renderHook(() => useReceiveWithStockDiff('p1'))
  await act(() => result.current.receive())
}

describe('receiving without the signed contract (AUT-4509)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.receive.mockResolvedValue({ vehicle_id: 'v1' })
  })

  it('receives and warns', async () => {
    await receive(true)

    expect(mocks.receive).toHaveBeenCalledWith({ id: 'p1', confirmStockDataOverwrite: false })
    expect(mocks.success).toHaveBeenCalled()
    expect(mocks.warning).toHaveBeenCalledWith(deVehicleStock.purchaseContract.signed.receivedWithout)
  })

  it('does not warn when the copy is stored', async () => {
    await receive(false)

    expect(mocks.warning).not.toHaveBeenCalled()
  })

  it('does not warn when receiving fails', async () => {
    mocks.receive.mockRejectedValue(new Error('refused'))
    await receive(true)

    expect(mocks.warning).not.toHaveBeenCalled()
    expect(mocks.error).toHaveBeenCalled()
  })
})

describe('receiving a purchase that changes the owner (AUT-4284)', () => {
  it('names the cleared fields', async () => {
    vi.clearAllMocks()
    mocks.receive.mockResolvedValue({ vehicle_id: 'v1', cleared_custom_fields: [{ key: 'flotte', label: 'Flottennummer', label_en: null }] })

    await receive(false)

    expect(mocks.success).toHaveBeenCalledWith(expect.any(String), { description: 'Geleerte Felder: Flottennummer', duration: 10_000 })
  })
})
