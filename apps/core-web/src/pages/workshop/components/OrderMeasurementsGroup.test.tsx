import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { useTyreMeasurements } from '@/api/tyre-measurements'
import { OrderMeasurementsGroup } from './OrderMeasurementsGroup'

const authRole = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole }))
const section = vi.hoisted(() => vi.fn(() => null))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/tyre-measurements', () => ({ useTyreMeasurements: vi.fn(() => ({ data: undefined })) }))
vi.mock('@/api/tyre-storage', () => ({ useTyreSetsByVehicle: () => ({ data: undefined }) }))
vi.mock('@/api/workshop-measurements', () => ({ useWorkshopMeasurements: () => ({ data: undefined }) }))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: section }))
vi.mock('@/components/workshop/WorkshopOrderMeasurementsSection', () => ({ WorkshopOrderMeasurementsSection: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('tyre measurements of an order by role (AUT-3896)', () => {
  it.each([
    ['ACCOUNTING', false],
    ['SALES', true],
    ['TECH', true],
  ] as const)('%s requests them: %s', (role, requests) => {
    authRole.role = role
    render(<OrderMeasurementsGroup orderId="o1" vehicleId="v1" tyreSets={null} />)

    expect(useTyreMeasurements).toHaveBeenCalledWith({ kind: 'order', id: 'o1' }, requests)
    expect(section.mock.calls.length > 0).toBe(requests)
  })
})
