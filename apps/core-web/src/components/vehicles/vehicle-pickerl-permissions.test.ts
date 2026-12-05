// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { canRecordVehicleInspection } from './vehicle-pickerl-permissions'

describe('canRecordVehicleInspection', () => {
  it('allows OWNER, ADMIN, and SALES', () => {
    expect(canRecordVehicleInspection(accessForRole('OWNER'))).toBe(true)
    expect(canRecordVehicleInspection(accessForRole('ADMIN'))).toBe(true)
    expect(canRecordVehicleInspection(accessForRole('SALES'))).toBe(true)
  })

  it('denies TECH, DEMO and missing access', () => {
    expect(canRecordVehicleInspection(accessForRole('TECH'))).toBe(false)
    expect(canRecordVehicleInspection(accessForRole('DEMO'))).toBe(false)
    expect(canRecordVehicleInspection(accessForRole(null))).toBe(false)
    expect(canRecordVehicleInspection(undefined)).toBe(false)
  })

  it.each(['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO', 'ACCOUNTING'] as const)(
    'keeps the former OWNER/ADMIN/SALES rule for %s',
    (role) => {
      const formerRule = ['OWNER', 'ADMIN', 'SALES'].includes(role)
      expect(canRecordVehicleInspection(accessForRole(role))).toBe(formerRule)
    },
  )
})
