import { describe, expect, it } from 'vitest'
import i18n from 'i18next'
import {
  auditActorTypeLabel,
  auditEntityTypeLabel,
  auditFieldLabel,
  buildAuditDiffRows,
  formatAuditTimestamp,
  isTechnicalAuditField,
  visibleChangedFields,
} from './audit-log-display'
import deEnums from '../../../../../locales/de/enums.json'
import enEnums from '../../../../../locales/en/enums.json'

const instance = i18n.createInstance()
await instance.init({ lng: 'de', ns: ['enums'], defaultNS: 'enums', resources: { de: { enums: deEnums }, en: { enums: enEnums } } })
const t = instance.getFixedT('de', 'enums')

describe('audit log display helpers', () => {
  it('translates entity types and falls back to a readable name', () => {
    expect(auditEntityTypeLabel(t, 'VehicleSale')).toBe('Fahrzeugverkauf')
    expect(auditEntityTypeLabel(t, 'CATALOG_ITEM')).toBe('Katalogartikel')
    expect(auditEntityTypeLabel(t, 'SomeNewModel')).toBe('SomeNewModel')
  })

  it('translates fields (snake and camel case) and falls back for unknown ones', () => {
    expect(auditFieldLabel(t, 'phone')).toBe('Telefon')
    expect(auditFieldLabel(t, 'customer_id')).toBe('Kunde')
    expect(auditFieldLabel(t, 'firstName')).toBe('Vorname')
    expect(auditFieldLabel(t, 'address_street')).toBe('Straße')
    expect(auditFieldLabel(t, 'vat_id')).toBe('UID-Nummer')
    expect(auditFieldLabel(t, 'brand_new_column')).toBe('brand_new_column')
  })

  it('translates fields in English too', () => {
    const tEn = instance.getFixedT('en', 'enums')
    expect(auditFieldLabel(tEn, 'phone')).toBe('Phone')
    expect(auditFieldLabel(tEn, 'address_city')).toBe('City')
    expect(auditEntityTypeLabel(tEn, 'VehicleSale')).toBe('Vehicle sale')
  })

  it('labels the generic `type` field per entity without leaking the Customer label', () => {
    expect(auditFieldLabel(t, 'type', 'Customer')).toBe('Kundentyp')
    expect(auditFieldLabel(t, 'type', 'StorageLocation')).toBe('Typ')
    expect(auditFieldLabel(t, 'type')).toBe('Typ')
    const tEn = instance.getFixedT('en', 'enums')
    expect(auditFieldLabel(tEn, 'type', 'WorkshopTaskLineItem')).toBe('Type')
  })

  it('translates actor types', () => {
    expect(auditActorTypeLabel(t, 'USER')).toBe('Benutzer')
    expect(auditActorTypeLabel(t, 'API_KEY')).toBe('API-Schlüssel')
  })

  it('marks technical fields', () => {
    for (const field of ['updatedAt', 'updated_at', 'phone_digits', 'name_normalized', 'cost_basis_snapshot']) {
      expect(isTechnicalAuditField(field)).toBe(true)
    }
    expect(isTechnicalAuditField('phone')).toBe(false)
    expect(visibleChangedFields(['phone', 'updatedAt', 'phone_digits'])).toEqual(['phone'])
    expect(visibleChangedFields(null)).toEqual([])
  })

  it('builds before/after rows and splits technical fields off', () => {
    const { rows, technical } = buildAuditDiffRows({
      diff: { phone: { before: '+43 1', after: '+43 2' }, phone_digits: { before: '431', after: '432' } },
      before: null,
      after: null,
      changedFields: ['phone', 'phone_digits', 'updatedAt'],
    })
    expect(rows).toEqual([{ field: 'phone', before: '+43 1', after: '+43 2' }])
    expect(technical.map((row) => row.field)).toEqual(['phone_digits', 'updatedAt'])
  })

  it('falls back to before/after state when there is no diff', () => {
    const { rows } = buildAuditDiffRows({ diff: null, before: { role: 'TECH' }, after: { role: 'ADMIN' }, changedFields: ['role'] })
    expect(rows).toEqual([{ field: 'role', before: 'TECH', after: 'ADMIN' }])
  })

  it('formats the time as dd.MM.yyyy, HH:mm in the workshop zone (de-AT)', () => {
    expect(formatAuditTimestamp('2026-12-06T09:36:58.000Z', 'Europe/Vienna')).toBe('06.12.2026, 10:36')
    expect(formatAuditTimestamp('nope', 'Europe/Vienna')).toBe('—')
  })
})
