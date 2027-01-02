import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import type { AuditLog } from '@/api/audit'
import { mappingRuleChanges, type CategoryLabel } from './audit-mapping-rules'

type AuditT = TFunction<'enums'>

const TECHNICAL_FIELD = /^(id|updated_?at|created_?at|tenant_?id|.*_digits|.*_normalized|.*_snapshot|.*_search|(.*_)?search_key)$/i

/** Internal columns that never reach the UI, not even in the folded technical table. */
const HIDDEN_FIELD = /^(pdf_.*|.*_sha256|.*_hash|.*_jti|snapshot_json|line_items_version|draft_revision|.*_digits|.*_normalized|.*_search|(.*_)?search_key|(?!hourly_rate_|cost_basis_).*_snapshot)$/i

/** AUT-4283: audit rows name a custom field by its key, which may end like a technical column. */
const CUSTOM_FIELD_PREFIX = 'custom_fields.'

/** Normalises `phoneDigits` and `phone_digits` to `phone_digits`, the key form used in the locale files. */
function toSnake(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase()
}

function isHiddenAuditField(field: string): boolean {
  if (field.startsWith(CUSTOM_FIELD_PREFIX)) return false
  return HIDDEN_FIELD.test(toSnake(field)) || HIDDEN_FIELD.test(field)
}

export function isTechnicalAuditField(field: string): boolean {
  if (field.startsWith(CUSTOM_FIELD_PREFIX)) return false
  return isHiddenAuditField(field) || TECHNICAL_FIELD.test(toSnake(field)) || TECHNICAL_FIELD.test(field)
}

/** Readable fallback for unmapped columns: `some_new_column` becomes `Some new column` (never empty, never snake_case). */
function humanizeAuditField(field: string): string {
  const words = toSnake(field).split('_').filter(Boolean).join(' ')
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : field
}

/** Entity-specific labels (`auditFieldByEntity`) win over the generic `auditField` ones. */
export function auditFieldLabel(t: AuditT, field: string, entityType?: string): string {
  // The key stays as it is: the row says which field was changed or cleared.
  if (field.startsWith(CUSTOM_FIELD_PREFIX)) return t('auditCustomField', { key: field.slice(CUSTOM_FIELD_PREFIX.length) })
  const key = toSnake(field)
  const entityKey = (entityType ?? '').replace(/[^A-Za-z0-9]/g, '').toLowerCase()
  const specific = entityKey ? t(`auditFieldByEntity.${entityKey}.${key}`, { defaultValue: '' }) : ''
  return specific || t(`auditField.${key}`, { defaultValue: humanizeAuditField(field) })
}

export function auditActorTypeLabel(t: AuditT, actorType: string): string {
  return t(`auditActorType.${actorType.toLowerCase()}`, { defaultValue: actorType })
}

export function formatAuditTimestamp(timestamp: string, timezone: string): string {
  return formatDateTime(timestamp, { timeZone: timezone })
}

export type AuditDiffRow = { field: string; before: unknown; after: unknown; key?: string; label?: string }

export type AuditDiffRows = { rows: AuditDiffRow[]; technical: AuditDiffRow[] }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function isChange(entry: unknown): entry is { before?: unknown; after?: unknown } {
  const record = asRecord(entry)
  return 'before' in record || 'after' in record
}

/** AUT-3498: types whose create and delete entries list the record's values; they carry no diff. */
const SNAPSHOT_ROW_TYPES: ReadonlySet<string> = new Set(['MarginRule', 'RevenueGroup', 'LaborCategory'])

function snapshotRows(log: Pick<AuditLog, 'before' | 'after'> & Partial<Pick<AuditLog, 'action' | 'entityType'>>): AuditDiffRow[] {
  if (!SNAPSHOT_ROW_TYPES.has(log.entityType ?? '') || (log.action !== 'CREATE' && log.action !== 'DELETE')) return []
  const created = log.action === 'CREATE'
  return Object.entries(asRecord(created ? log.after : log.before))
    .filter(([field, value]) => value !== null && !isTechnicalAuditField(field))
    .map(([field, value]) => ({ field, before: created ? null : value, after: created ? value : null }))
}

/** One row per changed account mapping instead of two unreadable lists. */
function expandMappingRules(row: AuditDiffRow, language: string, categoryLabel: CategoryLabel): AuditDiffRow[] {
  if (row.field !== 'mapping_rules') return [row]
  return mappingRuleChanges(row.before, row.after, language, categoryLabel).map((change) => ({ field: row.field, ...change }))
}

/** Rows for the before/after table; technical columns are split off so the sheet can fold them away. */
export function buildAuditDiffRows(
  log: Pick<AuditLog, 'diff' | 'before' | 'after' | 'changedFields'> & Partial<Pick<AuditLog, 'action' | 'entityType'>>,
  language: string = 'de',
  categoryLabel: CategoryLabel = (category) => category.label,
): AuditDiffRows {
  const diff = asRecord(log.diff)
  const before = asRecord(log.before)
  const after = asRecord(log.after)
  const fields = new Set<string>([...Object.keys(diff), ...(log.changedFields ?? [])])
  const rows: AuditDiffRow[] = []
  const technical: AuditDiffRow[] = []
  for (const field of fields) {
    if (isHiddenAuditField(field)) continue
    const entry = diff[field]
    const row: AuditDiffRow = isChange(entry)
      ? { field, before: entry.before, after: entry.after }
      : { field, before: before[field], after: after[field] }
    ;(isTechnicalAuditField(field) ? technical : rows).push(...expandMappingRules(row, language, categoryLabel))
  }
  return { rows: rows.length > 0 ? rows : snapshotRows(log), technical }
}

/** Where a value comes from, for the fields that are stored as codes, timestamps or lists. */
export type AuditValueContext = { entityType: string; field: string; timezone: string }

const EXTRA_WORK_CODE_FIELDS = new Set(['extra_work_answer', 'channel', 'moved_to_cost_bearer'])
const EXTRA_WORK_LINE_FIELDS = new Set(['removed_lines', 'moved_lines'])

/** AUT-3871: the answer to extra work is the proof of consent, so it reads as text and not as stored data. */
function formatExtraWorkValue(t: AuditT, value: unknown, { entityType, field, timezone }: AuditValueContext): string | null {
  if (entityType !== 'WorkshopOrder') return null
  if (EXTRA_WORK_CODE_FIELDS.has(field)) {
    return t(`auditValueByField.${field}.${String(value)}`, { defaultValue: String(value) })
  }
  if (field === 'agreed_at') return formatAuditTimestamp(String(value), timezone)
  if (field === 'amount_gross' || field === 'total_gross') return formatCurrency(Number(value))
  if (EXTRA_WORK_LINE_FIELDS.has(field) && Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—'
  return null
}

/** AUT-2921: the fiscal lock date is a calendar day stored at UTC midnight. */
function formatLockDateValue({ entityType, field }: AuditValueContext, value: unknown): string | null {
  return entityType === 'FinanceSettings' && (field === 'lock_date' || field === 'closing_date') ? formatDate(String(value), { timeZone: 'UTC' }) : null
}

function formatRoundingValue(t: AuditT, value: unknown, { entityType, field }: AuditValueContext): string | null {
  if (entityType !== 'MarginRule' || field !== 'rounding') return null
  return t(`auditValueByField.rounding.${String(value)}`, { defaultValue: String(value) })
}

export function formatAuditValue(t: AuditT, value: unknown, context?: AuditValueContext): string {
  if (value === null || value === undefined || value === '') return '—'
  const readable = context
    ? (formatLockDateValue(context, value) ?? formatRoundingValue(t, value, context) ?? formatExtraWorkValue(t, value, context))
    : null
  if (readable !== null) return readable
  if (value === true) return t('auditValue.yes')
  if (value === false) return t('auditValue.no')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function visibleChangedFields(fields: readonly string[] | null | undefined): string[] {
  return (fields ?? []).filter((field) => !isTechnicalAuditField(field))
}

/** Label helpers bound to the current language (keys live in the `enums` namespace). */
export function useAuditLabels() {
  const { t } = useTranslation('enums')
  return React.useMemo(
    () => ({
      field: (field: string, entityType?: string) => auditFieldLabel(t, field, entityType),
      actorType: (actorType: string) => auditActorTypeLabel(t, actorType),
      value: (value: unknown, context?: AuditValueContext) => formatAuditValue(t, value, context),
    }),
    [t],
  )
}
