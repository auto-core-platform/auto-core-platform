import { describe, expect, it } from 'vitest'
import i18n from 'i18next'
import {
  auditActorTypeLabel,
  auditFieldLabel,
  buildAuditDiffRows,
  formatAuditTimestamp,
  formatAuditValue,
  isTechnicalAuditField,
  visibleChangedFields,
} from './audit-log-display'
import deEnums from '../../../../../locales/de/enums.json'
import enEnums from '../../../../../locales/en/enums.json'

const instance = i18n.createInstance()
await instance.init({ lng: 'de', ns: ['enums'], defaultNS: 'enums', resources: { de: { enums: deEnums }, en: { enums: enEnums } } })
const t = instance.getFixedT('de', 'enums')

describe('audit log display helpers', () => {
  it('translates fields (snake and camel case) and falls back for unknown ones', () => {
    expect(auditFieldLabel(t, 'phone')).toBe('Telefon')
    expect(auditFieldLabel(t, 'customer_id')).toBe('Kunde')
    expect(auditFieldLabel(t, 'firstName')).toBe('Vorname')
    expect(auditFieldLabel(t, 'address_street')).toBe('Straße')
    expect(auditFieldLabel(t, 'vat_id')).toBe('UID-Nummer')
    expect(auditFieldLabel(t, 'brand_new_column')).toBe('Brand new column')
    expect(auditFieldLabel(t, 'brandNewColumn')).toBe('Brand new column')
    expect(auditFieldLabel(t, '_')).toBe('_')
  })

  it('translates fields in English too', () => {
    const tEn = instance.getFixedT('en', 'enums')
    expect(auditFieldLabel(tEn, 'phone')).toBe('Phone')
    expect(auditFieldLabel(tEn, 'address_city')).toBe('City')
  })

  it('labels the generic `type` field per entity without leaking the Customer label', () => {
    expect(auditFieldLabel(t, 'type', 'Customer')).toBe('Kundentyp')
    expect(auditFieldLabel(t, 'type', 'StorageLocation')).toBe('Typ')
    expect(auditFieldLabel(t, 'type')).toBe('Typ')
    const tEn = instance.getFixedT('en', 'enums')
    expect(auditFieldLabel(tEn, 'type', 'WorkshopTaskLineItem')).toBe('Type')
  })

  it('names a custom field with its unchanged key in both languages and never hides it', () => {
    const tEn = instance.getFixedT('en', 'enums')
    expect(auditFieldLabel(t, 'custom_fields.auftrag_text', 'WorkshopOrder')).toBe('Zusatzfeld: auftrag_text')
    expect(auditFieldLabel(tEn, 'custom_fields.flottennummer', 'Vehicle')).toBe('Custom field: flottennummer')
    expect(visibleChangedFields(['custom_fields.reifen_search', 'custom_fields.foto_hash'])).toEqual([
      'custom_fields.reifen_search',
      'custom_fields.foto_hash',
    ])
  })

  it('translates actor types', () => {
    expect(auditActorTypeLabel(t, 'USER')).toBe('Benutzer')
    expect(auditActorTypeLabel(t, 'API_KEY')).toBe('API-Schlüssel')
  })

  it('marks technical fields', () => {
    for (const field of ['updatedAt', 'updated_at', 'phone_digits', 'name_normalized', 'cost_basis_snapshot']) {
      expect(isTechnicalAuditField(field)).toBe(true)
    }
    for (const field of ['pdf_generated_at', 'pdf_render_input', 'pdf_storage_bucket', 'pdf_generation_error', 'pdf_sha256']) {
      expect(isTechnicalAuditField(field)).toBe(true)
    }
    expect(isTechnicalAuditField('phone')).toBe(false)
    expect(visibleChangedFields(['phone', 'updatedAt', 'phone_digits', 'plate_normalized', 'sku_search', 'text_snapshot'])).toEqual(['phone'])
    expect(visibleChangedFields(null)).toEqual([])
  })

  it('builds before/after rows and splits technical fields off', () => {
    const { rows, technical } = buildAuditDiffRows({
      diff: { phone: { before: '+43 1', after: '+43 2' }, cost_basis_snapshot: { before: '431', after: '432' } },
      before: null,
      after: null,
      changedFields: ['phone', 'cost_basis_snapshot', 'updatedAt'],
    })
    expect(rows).toEqual([{ field: 'phone', before: '+43 1', after: '+43 2' }])
    expect(technical.map((row) => row.field)).toEqual(['cost_basis_snapshot', 'updatedAt'])
  })

  it('falls back to before/after state when there is no diff', () => {
    const { rows } = buildAuditDiffRows({ diff: null, before: { role: 'TECH' }, after: { role: 'ADMIN' }, changedFields: ['role'] })
    expect(rows).toEqual([{ field: 'role', before: 'TECH', after: 'ADMIN' }])
  })

  it('shows the answer to extra work as text, in the workshop zone (AUT-3871)', () => {
    const value = (field: string, stored: unknown) =>
      formatAuditValue(t, stored, { entityType: 'WorkshopOrder', field, timezone: 'Europe/Vienna' })

    expect(value('extra_work_answer', 'CUSTOMER_AGREED')).toBe('Kunde hat zugestimmt')
    expect(value('channel', 'IN_PERSON')).toBe('Persönlich')
    expect(value('agreed_at', '2026-12-06T09:36:58.000Z')).toBe('06.12.2026, 10:36')
    expect(value('amount_gross', '611.88')).toContain('611,88')
    expect(value('removed_lines', ['Bremsen', 'Ölwechsel'])).toBe('Bremsen, Ölwechsel')
    expect(value('removed_lines', [])).toBe('—')
    expect(value('moved_lines', ['Bremsbelag'])).toBe('Bremsbelag')
    expect(value('moved_to_cost_bearer', 'INTERNAL')).toBe('Intern')
    // AUT-4749: a payer change writes all four bearers.
    expect(value('moved_to_cost_bearer', 'CUSTOMER')).toBe('Kunde')
    expect(value('moved_to_cost_bearer', 'WARRANTY')).toBe('Garantie')
    expect(formatAuditValue(t, 'PHONE', { entityType: 'Customer', field: 'channel', timezone: 'Europe/Vienna' })).toBe('PHONE')
  })

  it('shows the fiscal lock date as a calendar day (AUT-2921)', () => {
    const value = (stored: unknown, timezone = 'America/New_York') =>
      formatAuditValue(t, stored, { entityType: 'FinanceSettings', field: 'lock_date', timezone })

    expect(value('2026-11-30T00:00:00.000Z')).toBe('30.11.2026')
    expect(value(null)).toBe('—')
  })

  it('formats the time as dd.MM.yyyy, HH:mm in the workshop zone (de-AT)', () => {
    expect(formatAuditTimestamp('2026-12-06T09:36:58.000Z', 'Europe/Vienna')).toBe('06.12.2026, 10:36')
    expect(formatAuditTimestamp('nope', 'Europe/Vienna')).toBe('—')
  })
})

describe('credit note audit fields (AUT-4412)', () => {
  it.each(['de', 'en'] as const)('labels every logged credit note field in %s', (lng) => {
    for (const field of ['credit_number', 'status', 'date', 'reason', 'total_net', 'total_tax', 'total_gross', 'original_invoice_id', 'site_id', 'lines', 'reversal_number', 'reversal_date']) {
      expect(instance.exists(`auditField.${field}`, { lng }), field).toBe(true)
    }
  })
})

const AUDITED_COLUMNS: Record<string, string[]> = {
  WorkshopOrder: ['order_number', 'status', 'purpose', 'customer_id', 'bill_to_customer_id', 'vehicle_id', 'site_id', 'staging_location_id', 'mechanic_id', 'bay_id', 'online_booking_request_id', 'odometer', 'fuel_level', 'reported_issue', 'priority', 'notes', 'workshop_note', 'scheduled_start_at', 'scheduled_end_at', 'reschedule_notice_from_start_at', 'pickup_promised_at', 'callback_phone', 'approval_limit_cents', 'key_tag', 'vehicle_handed_over_at', 'vehicle_handed_over_by', 'total_gross', 'extra_work_answer', 'agreed_by_name', 'agreed_at', 'channel', 'amount_gross', 'removed_lines', 'part_quantity', 'part_returned', 'part_still_needed', 'moved_lines', 'moved_to_cost_bearer', 'move_reason', 'pdf_storage_bucket', 'pdf_storage_key', 'pdf_generated_at', 'pdf_generation_error', 'pdf_render_input'],
  WorkshopTask: ['workshop_order_id', 'title', 'status', 'mechanic_notes', 'cost_bearer', 'warranty_claim_id', 'mechanic_id', 'bay_id', 'scheduled_date', 'sequence', 'line_items_version'],
  WorkshopTaskLineItem: ['workshop_task_id', 'type', 'part_execution_status', 'item_no', 'item_no_search', 'description', 'requested_text', 'quantity', 'unit_price', 'gross_unit_price', 'catalog_item_id', 'source_system', 'external_operation_code', 'fitment_notes', 'cost_price_est', 'oem_numbers', 'labor_category_id', 'hourly_rate_snapshot', 'catalog_hit_jti', 'labor_operation_id', 'standard_aw', 'actual_hours', 'internal_cost_rate', 'deferred_part_reservation', 'package_version_id', 'package_group_id', 'cost_bearer', 'customer_share_pct'],
  WorkshopCheckIn: ['workshop_order_id', 'status', 'revision', 'condition_json', 'damage_markers_json', 'items_left', 'key_count', 'key_tag', 'odometer', 'fuel_level', 'snapshot_json', 'content_sha256', 'completed_at', 'completed_by_user_id', 'pdf_storage_bucket', 'pdf_storage_key', 'pdf_sha256', 'pdf_generated_at', 'inspection_id', 'signed_by_name', 'signed_at', 'acknowledgement_version', 'acknowledgement_text', 'device_hash', 'ip_hash'],
}

describe('workshop audit columns', () => {
  for (const lng of ['de', 'en'] as const) {
    it(`every column is hidden or has a readable ${lng} label`, () => {
      const tl = instance.getFixedT(lng, 'enums')
      for (const [entity, columns] of Object.entries(AUDITED_COLUMNS)) {
        for (const column of columns) {
          if (isTechnicalAuditField(column)) continue
          const label = auditFieldLabel(tl, column, entity)
          expect(label, `${entity}.${column}`).not.toMatch(/_/)
          expect(label, `${entity}.${column}`).not.toBe('')
          const key = column.toLowerCase()
          const mapped = instance.exists(`auditFieldByEntity.${entity.toLowerCase()}.${key}`, { lng }) || instance.exists(`auditField.${key}`, { lng })
          expect(mapped, `${entity}.${column} has a ${lng} label`).toBe(true)
        }
      }
    })
  }

  it('hides derived columns of other audited models', () => {
    for (const field of ['plate_normalized', 'sku_search', 'search_key', 'plate_search_key', 'vin_search_key', 'oem_normalized', 'margin_vat_snapshot', 'text_snapshot', 'profile_snapshot', 'email_normalized', 'phone_digits']) {
      expect(isTechnicalAuditField(field), field).toBe(true)
      expect(buildAuditDiffRows({ diff: { [field]: { before: 'a', after: 'b' } }, before: null, after: null, changedFields: [] }).technical, field).toEqual([])
    }
  })

  it('labels the technical columns that stay in the fold in German and English', () => {
    for (const lng of ['de', 'en'] as const) {
      const tl = instance.getFixedT(lng, 'enums')
      for (const column of ['id', 'createdAt', 'updatedAt', 'tenant_id', 'hourly_rate_snapshot', 'cost_basis_snapshot']) {
        expect(isTechnicalAuditField(column), column).toBe(true)
        expect(instance.exists(`auditField.${column.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}`, { lng }), `${lng} ${column}`).toBe(true)
        expect(auditFieldLabel(tl, column)).not.toMatch(/_/)
      }
    }
    expect(auditFieldLabel(t, 'updatedAt')).toBe('Geändert am')
  })

  it('keeps workshop-only labels out of other entities', () => {
    expect(auditFieldLabel(t, 'purpose', 'WorkshopOrder')).toBe('Auftragsart')
    expect(auditFieldLabel(t, 'purpose', 'CustomerConsent')).not.toBe('Auftragsart')
  })

  it('drops hidden columns from the diff rows entirely', () => {
    const { rows, technical } = buildAuditDiffRows({
      diff: { pdf_generated_at: { before: null, after: 'x' }, pdf_render_input: { before: null, after: {} }, mechanic_id: { before: 'a', after: 'b' } },
      before: null,
      after: null,
      changedFields: ['pdf_storage_bucket'],
    })
    expect(rows.map((r) => r.field)).toEqual(['mechanic_id'])
    expect(technical).toEqual([])
  })

  it('hides the draft counter of an incoming bill (AUT-3259)', () => {
    const { rows, technical } = buildAuditDiffRows({
      diff: { draft_revision: { before: 0, after: 1 }, total_amount: { before: '1', after: '2' } },
      before: null,
      after: null,
      changedFields: ['draft_revision', 'total_amount', 'updatedAt'],
    })
    expect(rows.map((r) => r.field)).toEqual(['total_amount'])
    expect(technical.map((r) => r.field)).toEqual(['updatedAt'])
    expect(visibleChangedFields(['draft_revision', 'total_amount'])).toEqual(['total_amount'])
  })

  it('shows Mechaniker/Mechanic and hides pdf_* columns', () => {
    expect(auditFieldLabel(t, 'mechanic_id', 'WorkshopOrder')).toBe('Mechaniker')
    expect(auditFieldLabel(t, 'staging_location_id', 'WorkshopOrder')).toBe('Bereitstellungsplatz')
    expect(auditFieldLabel(instance.getFixedT('en', 'enums'), 'mechanic_id', 'WorkshopOrder')).toBe('Mechanic')
    expect(visibleChangedFields(['mechanic_id', 'pdf_generated_at', 'pdf_render_input', 'pdf_storage_bucket'])).toEqual(['mechanic_id'])
  })
})
