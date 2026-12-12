import { describe, expect, it } from 'vitest'
import {
  buildTyreSettingsPayload,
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
    })
    expect(payload).not.toHaveProperty('tyreStorageReceiptEnabled')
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
