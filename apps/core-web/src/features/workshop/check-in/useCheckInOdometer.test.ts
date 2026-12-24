import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCheckInOdometer } from './useCheckInOdometer'

const mocks = vi.hoisted(() => ({ last: undefined as unknown, isLoading: false }))
vi.mock('@/api/workshop', () => ({ useLastKnownOdometer: () => ({ data: mocks.last, isLoading: mocks.isLoading }) }))

const lastReading = (odometer: number) => ({ odometer, recordedAt: null, orderNumber: null, source: 'VEHICLE' })

function setup(initial: number | null) {
  const onChange = vi.fn()
  const view = renderHook(() => {
    const [value, setValue] = useState(initial)
    const field = useCheckInOdometer({
      vehicleId: 'vehicle-1',
      value,
      readOnly: false,
      onChange: (next) => { onChange(next); setValue(next) },
    })
    return { field, value, replace: setValue }
  })
  const type = (text: string) => {
    for (let end = 1; end <= text.length; end += 1) act(() => view.result.current.field.change(text.slice(0, end)))
  }
  return { view, type, onChange }
}

describe('useCheckInOdometer (AUT-3903)', () => {
  beforeEach(() => { mocks.last = lastReading(100000); mocks.isLoading = false })

  it.each(['125.000', '125 000', '125000', '125,000'])('saves "%s" as 125000', (text) => {
    const { view, type } = setup(100000)
    type(text)
    expect(view.result.current.value).toBe(125000)
    expect(view.result.current.field.pending).toBe(false)
  })

  it('keeps the earlier reading while the text is invalid, not a half-typed prefix', () => {
    mocks.last = undefined
    const { view, type } = setup(88000)
    type('125x')
    expect(view.result.current.value).toBe(88000)
    expect(view.result.current.field.pending).toBe(true)
  })

  it('saves a lower reading only after the confirmation', () => {
    mocks.last = lastReading(150000)
    const { view, type, onChange } = setup(150000)
    type('125.000')
    expect(onChange).not.toHaveBeenCalled()
    expect(view.result.current.field.needsConfirm).toBe(true)
    act(() => view.result.current.field.confirm())
    expect(view.result.current.value).toBe(125000)
    expect(view.result.current.field.pending).toBe(false)
    expect(view.result.current.field.needsConfirm).toBe(false)
  })

  it('does not ask again for the lower reading that is already saved', () => {
    mocks.last = lastReading(150000)
    const { view } = setup(125000)
    expect(view.result.current.field.text).toBe('125.000')
    expect(view.result.current.field.needsConfirm).toBe(false)
  })

  it('shows a draft that was replaced from outside', () => {
    const { view, type } = setup(100000)
    type('abc')
    act(() => view.result.current.replace(110000))
    expect(view.result.current.field.text).toBe('110.000')
    expect(view.result.current.field.pending).toBe(false)
  })

  it('holds an edit while the last reading is loading and then asks for the confirmation', () => {
    mocks.last = undefined
    mocks.isLoading = true
    const { view, type, onChange } = setup(120000)
    type('125.000')
    expect(onChange).not.toHaveBeenCalled()
    expect(view.result.current.field.pending).toBe(true)
    mocks.last = lastReading(150000)
    mocks.isLoading = false
    view.rerender()
    expect(view.result.current.field.needsConfirm).toBe(true)
    expect(view.result.current.field.pending).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes back a saved lower reading when the last reading arrives late, also after leaving the field', () => {
    mocks.last = undefined
    const { view, type } = setup(120000)
    type('125.000')
    act(() => view.result.current.field.settle())
    expect(view.result.current.value).toBe(125000)
    mocks.last = lastReading(150000)
    view.rerender()
    expect(view.result.current.field.needsConfirm).toBe(true)
    expect(view.result.current.field.pending).toBe(true)
  })

  it('takes back a lower reading that arrives late while the field still has focus', () => {
    mocks.last = undefined
    const { view, type } = setup(120000)
    type('125.000')
    mocks.last = lastReading(150000)
    view.rerender()
    expect(view.result.current.value).toBe(120000)
    act(() => view.result.current.field.confirm())
    expect(view.result.current.value).toBe(125000)
    expect(view.result.current.field.pending).toBe(false)
  })

  it('saves and reports a missing last reading when it cannot be loaded', () => {
    mocks.last = undefined
    const { view, type } = setup(120000)
    type('125.000')
    expect(view.result.current.value).toBe(125000)
    expect(view.result.current.field.lastUnavailable).toBe(true)
  })
})
