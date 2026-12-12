import type { ColumnFiltersState } from '@tanstack/react-table'
import type { ListAuditLogsOptions } from '@/api/audit'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { formatLocalDateInZone, parseIsoDateOnly, zonedWallClockToUtc } from '@/lib/format'

export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE'
export type AuditRangePreset = 'today' | 'week' | 'month'

export type AuditFilterValues = {
  action: AuditAction | ''
  entityType: string
  entityId: string
  actor: string
  from: string
  to: string
}

const ACTIONS: readonly string[] = ['CREATE', 'UPDATE', 'DELETE']
const SORT_FIELDS = ['occurredAt', 'action', 'entityType', 'entityId'] as const
type AuditSortField = (typeof SORT_FIELDS)[number]

function toSortField(field: string | undefined): AuditSortField | undefined {
  return SORT_FIELDS.find((candidate) => candidate === field)
}
const DAY_MS = 24 * 60 * 60 * 1000

export function readAuditFilters(filters: DataTableQueryParams['filters']): AuditFilterValues {
  const value = (field: string) => filters.find((filter) => filter.field === field)?.value ?? ''
  const action = value('action')
  return {
    action: ACTIONS.includes(action) ? (action as AuditAction) : '',
    entityType: value('entityType'),
    entityId: value('entityId'),
    actor: value('actor'),
    from: value('from'),
    to: value('to'),
  }
}

export function withAuditFilter(previous: ColumnFiltersState, id: keyof AuditFilterValues, value: string): ColumnFiltersState {
  const others = previous.filter((filter) => filter.id !== id)
  return value ? [...others, { id, value }] : others
}

function shiftDay(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Quick range in the workshop's calendar: ends today, starts today / 6 days ago / the 1st of the month. */
export function auditPresetRange(preset: AuditRangePreset, now: Date, timeZone: string): { from: string; to: string } {
  const today = formatLocalDateInZone(now, timeZone)
  if (preset === 'today') return { from: today, to: today }
  if (preset === 'week') return { from: shiftDay(today, -6), to: today }
  return { from: `${today.slice(0, 8)}01`, to: today }
}

function dayStartUtc(isoDate: string, timeZone: string): Date {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  return zonedWallClockToUtc(timeZone, year, month, day, 0, 0)
}

/** Whole local days, inclusive: `from` 00:00 up to the last millisecond of `to` in the workshop time zone. */
export function auditRangeToIso(from: string, to: string, timeZone: string): { startDate?: string; endDate?: string } {
  return {
    startDate: from ? dayStartUtc(from, timeZone).toISOString() : undefined,
    endDate: to ? new Date(dayStartUtc(shiftDay(to, 1), timeZone).getTime() - 1).toISOString() : undefined,
  }
}

export function buildAuditLogQuery(
  params: DataTableQueryParams,
  filters: AuditFilterValues,
  timeZone: string,
): ListAuditLogsOptions {
  const sortField = toSortField(params.sortField)
  return {
    page: params.page,
    limit: params.pageSize,
    search: params.search?.trim() || undefined,
    sortField,
    sortDirection: sortField ? params.sortDirection : undefined,
    action: filters.action || undefined,
    entityType: filters.entityType.trim() || undefined,
    entityId: filters.entityId.trim() || undefined,
    actorUserId: filters.actor || undefined,
    ...auditRangeToIso(filters.from, filters.to, timeZone),
  }
}

/** Entity types for the filter: the logged ones plus the active selection (a deep link may name an unlisted type). */
export function auditEntityTypeOptions(logged: readonly string[], selected: string): string[] {
  return selected && !logged.includes(selected) ? [...logged, selected] : [...logged]
}
