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

describe('useLoanerReturnForm begun damage (AUT-3980)', () => {
  it('returns the begun damage on validate, or null while it is incomplete', () => {
    const { result } = renderHook(() => useLoanerReturnForm(null, undefined))
    act(() => {
      result.current.setOdometer('15000')
      result.current.setFuel('50')
      result.current.damage.patch({ zone: 'ROOF' })
    })
    let drafts: ReturnType<typeof result.current.validate> = []
    act(() => {
      drafts = result.current.validate()
    })
    expect(drafts).toBeNull()
    expect(result.current.damage.error).toBe('note')

    act(() => result.current.damage.patch({ note: 'Delle' }))
    act(() => {
      drafts = result.current.validate()
    })
    expect(drafts).toMatchObject([{ zone: 'ROOF', note: 'Delle' }])
  })

  it('is untouched with the prefilled fuel and dirty after an entry', () => {
    const { result } = renderHook(() => useLoanerReturnForm({ id: 'b1', fuelOut: 75 }, undefined))
    expect(result.current.dirty).toBe(false)
    act(() => result.current.damage.patch({ note: 'Delle' }))
    expect(result.current.dirty).toBe(true)
  })
})
