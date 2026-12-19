import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { components } from '@/api/generated/openapi'
import { useVehicleDialogSubmit } from './use-vehicle-dialog-submit'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/api/vehicles', () => ({
  useCreateVehicle: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const payload = { make: 'VW', model: 'Golf', year: 2020 } as components['schemas']['CreateVehicleDto']

describe('useVehicleDialogSubmit hints (AUT-2574)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the first-registration hint after the save went through, and closes', async () => {
    mocks.create.mockResolvedValue({ id: 'v1', warnings: ['FIRST_REGISTRATION_BEFORE_PRODUCTION_YEAR'] })
    const finish = vi.fn()
    const { result } = renderHook(() => useVehicleDialogSubmit({ isOpen: true, finish }))

    await act(() => result.current.submit(payload))

    expect(toast.warning).toHaveBeenCalledWith(deVehicles.dialog.firstRegistrationBeforeYear)
    expect(finish).toHaveBeenCalled()
  })

  it('shows no hint for a vehicle without warnings', async () => {
    mocks.create.mockResolvedValue({ id: 'v1' })
    const { result } = renderHook(() => useVehicleDialogSubmit({ isOpen: true, finish: vi.fn() }))

    await act(() => result.current.submit(payload))

    expect(toast.warning).not.toHaveBeenCalled()
  })
})
