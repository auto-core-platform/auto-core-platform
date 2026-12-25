import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { ContainedNovaField } from './ContainedNovaField'

const capability = vi.hoisted(() => ({ nova: true }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ isPending: false, data: { effectiveCapabilities: { nova: capability.nova } } }),
  selectEffectiveCapabilities: (session: { effectiveCapabilities: unknown }) => session.effectiveCapabilities,
}))

describe('ContainedNovaField (AUT-4568)', () => {
  afterEach(cleanup)

  it('WHEN the company is Austrian THEN the amount can be entered', () => {
    capability.nova = true
    const onChange = vi.fn()
    render(<ContainedNovaField value="" disabled={false} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText(deVehicleStock.purchase.containedNova), { target: { value: '1450' } })

    expect(onChange).toHaveBeenCalledWith('1450')
  })

  it('WHEN the company is German THEN the field is not shown', () => {
    capability.nova = false
    render(<ContainedNovaField value="" disabled={false} onChange={vi.fn()} />)

    expect(screen.queryByLabelText(deVehicleStock.purchase.containedNova)).not.toBeInTheDocument()
  })
})
