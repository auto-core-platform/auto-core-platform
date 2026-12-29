import { cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { CheckInVehicleStep } from './CheckInVehicleStep'
import type { CheckInDraftSnapshot } from './check-in-draft'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({ useLastKnownOdometer: () => ({ data: undefined, isLoading: false }) }))
vi.mock('./WorkshopCheckInInspectionChecklist', () => ({ WorkshopCheckInInspectionChecklist: () => null }))

afterEach(cleanup)

const initial: CheckInDraftSnapshot = {
  odometer: null,
  fuel_level: 50,
  items_left: '',
  key_count: 0,
  warning_lights: [],
  condition: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers: [],
}

describe('CheckInVehicleStep km (AUT-3903)', () => {
  it('hands "125.000" to the draft as 125000', () => {
    const saved = vi.fn()
    function Harness() {
      const [draft, setDraft] = useState(initial)
      return (
        <CheckInVehicleStep
          orderId="order-1"
          vehicleId="vehicle-1"
          draft={draft}
          readOnly={false}
          showChecklistErrors={false}
          onPatch={(patch) => { saved(patch.odometer); setDraft((current) => ({ ...current, ...patch })) }}
          onPatchCondition={() => {}}
          onOdometerPendingChange={() => {}}
        />
      )
    }
    render(<Harness />)
    fireEvent.change(document.getElementById('check-in-odometer') as HTMLInputElement, { target: { value: '125.000' } })
    expect(saved).toHaveBeenLastCalledWith(125000)
  })
})

describe('CheckInVehicleStep not readable and 0 km (AUT-3912)', () => {
  function renderStep(start: CheckInDraftSnapshot) {
    const onPatch = vi.fn()
    function Harness() {
      const [draft, setDraft] = useState(start)
      return (
        <CheckInVehicleStep
          orderId="order-1"
          vehicleId="vehicle-1"
          draft={draft}
          readOnly={false}
          showChecklistErrors={false}
          onPatch={(patch) => { onPatch(patch); setDraft((current) => ({ ...current, ...patch })) }}
          onPatchCondition={() => {}}
          onOdometerPendingChange={() => {}}
        />
      )
    }
    render(<Harness />)
    return onPatch
  }
  const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement

  it('WHEN ticked THEN the numbers are dropped and the fields locked', () => {
    const onPatch = renderStep({ ...initial, odometer: 1000 })
    fireEvent.click(byTestId('unreadable-odometer'))
    fireEvent.click(byTestId('unreadable-fuel'))
    expect(onPatch).toHaveBeenCalledWith({ odometer_unreadable: true, odometer: null })
    expect(onPatch).toHaveBeenCalledWith({ fuel_level_unreadable: true, fuel_level: null })
    expect(document.getElementById('check-in-odometer')).toBeDisabled()
    expect(document.getElementById('check-in-fuel')).toBeDisabled()
  })

  it('WHEN 0 km is typed THEN it is saved only after the confirmation', () => {
    const onPatch = renderStep(initial)
    fireEvent.change(document.getElementById('check-in-odometer') as HTMLInputElement, { target: { value: '0' } })
    expect(onPatch).not.toHaveBeenCalledWith({ odometer: 0 })
    fireEvent.click(document.querySelector('[data-action-id="workOrder.confirmCheckInOdometer"]') as HTMLElement)
    expect(onPatch).toHaveBeenLastCalledWith({ odometer: 0 })
  })
})

describe('CheckInVehicleStep key tag (AUT-4041)', () => {
  it('takes the number or hook of the key into the draft', () => {
    const onPatch = vi.fn()
    render(
      <CheckInVehicleStep
        orderId="order-1"
        vehicleId="vehicle-1"
        draft={{ ...initial, key_tag: '' }}
        readOnly={false}
        showChecklistErrors={false}
        onPatch={onPatch}
        onPatchCondition={() => {}}
        onOdometerPendingChange={() => {}}
      />,
    )
    const input = document.getElementById('check-in-key-tag') as HTMLInputElement
    expect(input).toHaveAttribute('maxlength', '20')
    fireEvent.change(input, { target: { value: 'Haken 12' } })
    expect(onPatch).toHaveBeenLastCalledWith({ key_tag: 'Haken 12' })
  })
})
