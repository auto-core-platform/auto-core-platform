import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderVehicleRows } from './OrderVehicleRows'

registerGermanUiForTests()

const auth = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
const rows = vi.hoisted(() => ({ tyres: vi.fn((_props: { readOnly?: boolean }) => <section>Reifen</section>), identity: vi.fn((_props: { readOnly?: boolean }) => null) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: rows.tyres }))
vi.mock('@/components/workshop/WorkshopOrderMeasurementsSection', () => ({ WorkshopOrderMeasurementsSection: () => null }))
vi.mock('./OrderCheckInRow', () => ({ OrderCheckInRow: () => null }))
vi.mock('@/components/workshop/VehicleIdentityBanner', () => ({ VehicleIdentityBanner: rows.identity }))

function renderRows(readOnly = false) {
  render(<OrderVehicleRows order={{ id: 'o1', status: 'IN_PROGRESS', vehicle: { id: 'v1' } } as WorkshopOrder} readOnly={readOnly} tyreSets={<section>Einlagerung</section>} />)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('OrderVehicleRows', () => {
  // The row asks for the measurements itself, so without it nothing is requested.
  it.each([
    ['ACCOUNTING', false],
    ['SALES', true],
    ['TECH', true],
  ] as const)('%s gets the tyre measurements: %s (AUT-3896)', (role, shown) => {
    auth.role = role
    renderRows()
    expect(rows.tyres.mock.calls.length > 0).toBe(shown)
    expect(within(screen.getByTestId('order-vehicle-rows')).getByText('Einlagerung')).toBeInTheDocument()
  })

  it.each([true, false])('passes on that the order is locked: %s', (readOnly) => {
    auth.role = 'SALES'
    renderRows(readOnly)
    expect(rows.tyres.mock.lastCall?.[0]).toMatchObject({ readOnly })
    expect(rows.identity.mock.lastCall?.[0]).toMatchObject({ readOnly })
  })
})
