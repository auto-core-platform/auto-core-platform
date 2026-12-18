import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useLoanerReturnForm } from './use-loaner-return-form'

describe('useLoanerReturnForm field errors', () => {
  it('clears the odometer and fuel error as soon as the field changes', () => {
    const { result } = renderHook(() => useLoanerReturnForm(null, undefined))
    act(() => {
      result.current.validate()
    })
    expect(result.current.errors.odometer).toBe('odometerRequired')
    expect(result.current.errors.fuel).toBe('fuelRequired')

    act(() => result.current.setOdometer('15000'))
    expect(result.current.errors.odometer).toBeUndefined()
    expect(result.current.errors.fuel).toBe('fuelRequired')

    act(() => result.current.setFuel('50'))
    expect(result.current.errors.fuel).toBeUndefined()
  })
})
