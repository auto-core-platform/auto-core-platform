import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { emptyVehicleForm } from '@/features/workshop/intake-form'
import { useIntakeDialogPrefill } from './use-intake-dialog-prefill'

function setup(args: { open: boolean; initialTab?: 'existing' | 'new-vehicle'; initialVin?: string }) {
  const setActiveTab = vi.fn()
  const setCustomerMode = vi.fn()
  const setNewVehicle = vi.fn()
  renderHook(() => useIntakeDialogPrefill({ ...args, setActiveTab, setCustomerMode, setNewVehicle }))
  return { setActiveTab, setCustomerMode, setNewVehicle }
}

describe('useIntakeDialogPrefill', () => {
  it('does nothing while closed or without a tab', () => {
    expect(setup({ open: false, initialTab: 'new-vehicle' }).setActiveTab).not.toHaveBeenCalled()
    expect(setup({ open: true }).setActiveTab).not.toHaveBeenCalled()
  })

  it('opens the new-vehicle tab with a new customer and the typed VIN', () => {
    const { setActiveTab, setCustomerMode, setNewVehicle } = setup({ open: true, initialTab: 'new-vehicle', initialVin: 'ZFA31200000999001' })
    expect(setActiveTab).toHaveBeenCalledWith('new-vehicle')
    expect(setCustomerMode).toHaveBeenCalledWith('new')
    const update = setNewVehicle.mock.calls[0][0] as (vehicle: ReturnType<typeof emptyVehicleForm>) => { vin: string }
    expect(update(emptyVehicleForm()).vin).toBe('ZFA31200000999001')
  })

  it('keeps the customer mode and VIN untouched for the existing tab', () => {
    const { setActiveTab, setCustomerMode, setNewVehicle } = setup({ open: true, initialTab: 'existing', initialVin: 'X' })
    expect(setActiveTab).toHaveBeenCalledWith('existing')
    expect(setCustomerMode).not.toHaveBeenCalled()
    expect(setNewVehicle).not.toHaveBeenCalled()
  })
})
