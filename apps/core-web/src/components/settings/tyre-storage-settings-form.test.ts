import { describe, expect, it } from 'vitest'
import {
  buildTyreSettingsPayload,
  getSwapDayMonthMax,
  getTyreSettingsErrors,
  parseStorageFeeCents,
  toTyreSettingsDraft,
} from './tyre-storage-settings-form'

const stored = {
  recommendationOverrides: {},
  summerSwapMonth: 4,
  summerSwapDay: 1,
  winterSwapMonth: 10,
  winterSwapDay: 15,
  dueForSwapDays: 14,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: true,
  tyreStorageReceiptEnabled: false,
  prepareLeadWorkingDays: 1,
  storageFeeCents: null,
  storageFeeDescription: null,
  storageFeeCurrentPeriod: null,
  storageFeeGraceWeeks: 6,
}

describe('tyre storage settings form', () => {
  it('maps stored values to a draft and back without the receipt flag', () => {
    const payload = buildTyreSettingsPayload(toTyreSettingsDraft(stored))
    expect(payload).toEqual({
      tyreQrScanEnabled: false,
      tyrePrepareListEnabled: true,
      prepareLeadWorkingDays: 1,
      summerSwapMonth: 4,
      summerSwapDay: 1,
      winterSwapMonth: 10,
      winterSwapDay: 15,
      dueForSwapDays: 14,
      storageFeeCents: null,
      storageFeeDescription: null,
      storageFeeGraceWeeks: 6,
    })
    expect(payload).not.toHaveProperty('tyreStorageReceiptEnabled')
  })

  it.each([
    ['0', true],
    ['26', true],
    ['27', false],
    ['', false],
    ['1.5', false],
  ])('AUT-4694: accepts a grace period of %j weeks: %s', (value, valid) => {
    const draft = { ...toTyreSettingsDraft(stored), storageFeeGraceWeeks: value }
    expect(buildTyreSettingsPayload(draft) !== null).toBe(valid)
  })

  it.each(['0', '11', '', '1.5', '-1', 'abc'])('rejects lead time %j', (value) => {
    const draft = { ...toTyreSettingsDraft(stored), prepareLeadWorkingDays: value }
    expect(getTyreSettingsErrors(draft)).toEqual(['prepareLeadWorkingDays'])
    expect(buildTyreSettingsPayload(draft)).toBeNull()
  })

  it.each(['1', '2', '10'])('accepts lead time %s', (value) => {
    const draft = { ...toTyreSettingsDraft(stored), prepareLeadWorkingDays: value }
    expect(getTyreSettingsErrors(draft)).toEqual([])
  })

  it('validates swap months, days and the due window', () => {
    const draft = {
      ...toTyreSettingsDraft(stored),
      summerSwapMonth: '13',
      winterSwapDay: '32',
      dueForSwapDays: '181',
    }
    expect(getTyreSettingsErrors(draft)).toEqual(['summerSwapMonth', 'winterSwapDay', 'dueForSwapDays'])
  })

  it.each([
    ['2', '30', 'summerSwapDay'],
    ['2', '31', 'summerSwapDay'],
    ['4', '31', 'summerSwapDay'],
  ])('rejects day that month %s does not have (%s)', (month, day, field) => {
    const draft = { ...toTyreSettingsDraft(stored), summerSwapMonth: month, summerSwapDay: day }
    expect(getTyreSettingsErrors(draft)).toEqual([field])
    expect(buildTyreSettingsPayload(draft)).toBeNull()
  })

  it('accepts 29 February and 31 January, reports the month maximum', () => {
    const base = toTyreSettingsDraft(stored)
    expect(getTyreSettingsErrors({ ...base, winterSwapMonth: '2', winterSwapDay: '29' })).toEqual([])
    expect(getTyreSettingsErrors({ ...base, winterSwapMonth: '1', winterSwapDay: '31' })).toEqual([])
    expect(getSwapDayMonthMax({ ...base, winterSwapMonth: '4', winterSwapDay: '31' }, 'winterSwapDay')).toBe(30)
    expect(getSwapDayMonthMax({ ...base, winterSwapMonth: '4', winterSwapDay: '31' }, 'dueForSwapDays')).toBeNull()
  })

  it.each([
    ['45', 4500],
    ['45,5', 4550],
    ['45.50', 4550],
    ['0,01', 1],
    ['', null],
    ['  ', null],
  ])('parses the storage fee %j to %j cents', (raw, cents) => {
    expect(parseStorageFeeCents(raw)).toBe(cents)
  })

  it.each(['0', '0,00', 'abc', '-5', '1,234', '10001', '12 €'])('rejects the storage fee %j', (raw) => {
    expect(parseStorageFeeCents(raw)).toBeUndefined()
    expect(buildTyreSettingsPayload({ ...toTyreSettingsDraft(stored), storageFee: raw })).toBeNull()
  })

  it('round-trips the storage fee and trims its text', () => {
    const draft = toTyreSettingsDraft({ ...stored, storageFeeCents: 4550, storageFeeDescription: 'Lager' })
    expect(draft.storageFee).toBe('45,50')
    expect(buildTyreSettingsPayload({ ...draft, storageFeeDescription: '  Einlagerung  ' })).toMatchObject({
      storageFeeCents: 4550,
      storageFeeDescription: 'Einlagerung',
    })
  })
})
