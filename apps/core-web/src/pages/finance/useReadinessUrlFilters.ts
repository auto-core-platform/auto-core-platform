import { useCallback, type SetStateAction } from 'react'
import { useSearchParams } from 'react-router-dom'
import type {
  AccountingExportBlockerCode,
  AccountingExportDocumentKind,
  AccountingExportStatusFilter,
  AccountingExportReadinessStatus,
} from '@/api/useAccountingExportReadiness'
import { useLegalEntities } from '@/api/site-admin'
import { DOCUMENT_KINDS, EXPORT_STATUS_FILTERS, FILTERABLE_REASON_CODES } from './accounting-export-readiness-parts'

const formatIsoDate = (date: Date) => {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

const previousMonthRange = (today: Date) => ({
  dateFrom: formatIsoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
  dateTo: formatIsoDate(new Date(today.getFullYear(), today.getMonth(), 0)),
})

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const toIsoDate = (value: string | null) => {
  if (!value || !ISO_DATE.test(value)) return undefined
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? undefined : value
}

const oneOf = <T extends string>(options: readonly T[], value: string | null) =>
  options.find((option) => option === value)

/** Filter keys in the URL, so back, reload and shared links show the same list. */
type FilterKey = 'legalEntityId' | 'dateFrom' | 'dateTo' | 'status' | 'reason' | 'documentKind' | 'exportStatus' | 'search'

const STATUSES: readonly AccountingExportReadinessStatus[] = ['EXPORTABLE', 'BLOCKED']

/** Entity, period, status, reason, document kind and export status of the readiness page, kept in the URL. */
export function useReadinessUrlFilters() {
  const legalEntitiesQuery = useLegalEntities()
  const legalEntities = legalEntitiesQuery.data ?? []
  const [searchParams, setSearchParams] = useSearchParams()

  const setFilterParams = useCallback(
    (patch: Partial<Record<FilterKey, string>>) =>
      setSearchParams((current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        next.delete('page')
        return next
      }),
    [setSearchParams],
  )

  const urlEntityId = searchParams.get('legalEntityId') ?? ''
  const selectedEntityId = legalEntities.some((entity) => entity.id === urlEntityId) ? urlEntityId : ''
  const setSelectedEntityId = (id: string) => setFilterParams({ legalEntityId: id })
  const legalEntityId =
    selectedEntityId || legalEntities.find((entity) => entity.is_active)?.id || legalEntities[0]?.id || ''

  const defaultPeriod = previousMonthRange(new Date())
  const period = {
    dateFrom: toIsoDate(searchParams.get('dateFrom')) ?? defaultPeriod.dateFrom,
    dateTo: toIsoDate(searchParams.get('dateTo')) ?? defaultPeriod.dateTo,
  }
  const setPeriod = (update: SetStateAction<typeof period>) => {
    const next = typeof update === 'function' ? update(period) : update
    // A cleared field keeps its last valid date: dropping the key would refill it with the default month.
    setFilterParams({ dateFrom: next.dateFrom || period.dateFrom, dateTo: next.dateTo || period.dateTo })
  }

  const reason: AccountingExportBlockerCode | '' = oneOf(FILTERABLE_REASON_CODES, searchParams.get('reason')) ?? ''
  // A reason already narrows to blocked documents; keeping "exportable" would empty the list.
  const setReason = (next: AccountingExportBlockerCode | '') => setFilterParams({ reason: next, status: '' })
  const status: AccountingExportReadinessStatus | '' = oneOf(STATUSES, searchParams.get('status')) ?? ''
  /** A summary card shows exactly its documents, so the other list filters and the search are dropped. */
  const showStatus = (next: AccountingExportReadinessStatus | '') =>
    // `search` belongs to the table, which re-reads it from the URL: clearing only its state would bring it back.
    setFilterParams({ status: next, reason: '', documentKind: '', exportStatus: '', ...(next ? { search: '' } : {}) })
  const documentKind: AccountingExportDocumentKind | '' = oneOf(DOCUMENT_KINDS, searchParams.get('documentKind')) ?? ''
  const setDocumentKind = (next: AccountingExportDocumentKind | '') => setFilterParams({ documentKind: next })
  const exportStatus: AccountingExportStatusFilter | '' = oneOf(EXPORT_STATUS_FILTERS, searchParams.get('exportStatus')) ?? ''
  const setExportStatus = (next: AccountingExportStatusFilter | '') => setFilterParams({ exportStatus: next })
  const clearListFilters = () => showStatus('')

  return {
    legalEntitiesQuery,
    legalEntities,
    legalEntityId,
    setSelectedEntityId,
    period,
    setPeriod,
    reason,
    setReason,
    clearListFilters,
    status,
    showStatus,
    documentKind,
    setDocumentKind,
    exportStatus,
    setExportStatus,
  }
}
