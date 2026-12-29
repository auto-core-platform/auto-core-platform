import { describe, expect, it } from 'vitest'
import type { LoanerVehicle } from '@/api/loaner-vehicles'
import { buildLoanerVehicleEdit, loanerVehicleEditFields } from './loaner-vehicle-edit'

const fields = { name: ' Scala Ersatz ', rate: '45', insurance: ' Vollkasko ', insuranceValidUntil: '', prepare: true, tank: '45' }

describe('buildLoanerVehicleEdit', () => {
  it('builds the PATCH body with the preparation flag', () => {
    expect(buildLoanerVehicleEdit(fields)).toEqual({
      ok: true,
      data: { displayName: 'Scala Ersatz', dailyRateCents: 4500, insuranceNote: 'Vollkasko', insuranceValidUntil: null, prepareAfterReturn: true, tankLiters: 45 },
    })
  })

  it('clears an empty rate and insurance note', () => {
    expect(buildLoanerVehicleEdit({ ...fields, rate: ' ', insurance: '', insuranceValidUntil: '', prepare: false })).toMatchObject({
      ok: true,
      data: { dailyRateCents: null, insuranceNote: null, prepareAfterReturn: false },
    })
  })

  it('rejects an empty name and an invalid rate', () => {
    expect(buildLoanerVehicleEdit({ ...fields, name: ' ' })).toEqual({ ok: false, error: 'nameRequired' })
    expect(buildLoanerVehicleEdit({ ...fields, rate: 'abc' })).toEqual({ ok: false, error: 'rateInvalid' })
  })

  it('clears an empty tank size and rejects one that is no whole number of litres (AUT-3993)', () => {
    expect(buildLoanerVehicleEdit({ ...fields, tank: ' ' })).toMatchObject({ ok: true, data: { tankLiters: null } })
    expect(buildLoanerVehicleEdit({ ...fields, tank: '45,5' })).toEqual({ ok: false, error: 'tankInvalid' })
    expect(buildLoanerVehicleEdit({ ...fields, tank: '0' })).toEqual({ ok: false, error: 'tankInvalid' })
  })
})

describe('loanerVehicleEditFields', () => {
  it('fills the form from the vehicle', () => {
    const vehicle = { displayName: 'Golf', dailyRateCents: 4500, insuranceNote: null, prepareAfterReturn: true } as LoanerVehicle
    expect(loanerVehicleEditFields(vehicle)).toEqual({ name: 'Golf', rate: '45,00', insurance: '', insuranceValidUntil: '', prepare: true, tank: '' })
  })

  it('leaves the rate empty without a daily rate', () => {
    const vehicle = { displayName: 'Golf', dailyRateCents: null, insuranceNote: 'Vollkasko', prepareAfterReturn: false } as LoanerVehicle
    expect(loanerVehicleEditFields(vehicle)).toMatchObject({ rate: '', insurance: 'Vollkasko', insuranceValidUntil: '', prepare: false })
  })
})
