import * as React from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { Eye, ShieldAlert, User, Server, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { AuditLog } from '@/api/audit'
import { useAuditEntityTypes, useAuditLogs } from '@/api/audit'
import { useWorkshopSettings } from '@/api/workshop'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { useTenantMembers } from '@/api/tenant-members'
import { AuditEntityCell } from './AuditEntityCell'
import { AuditEntityTypeBadge } from './AuditEntityTypeBadge'
import { AuditIntegrityStatus } from './AuditIntegrityStatus'
import { AuditLogFilters } from './AuditLogFilters'
import {
  auditPresetRange,
  buildAuditLogQuery,
  readAuditFilters,
  withAuditFilter,
  type AuditFilterValues,
  type AuditRangePreset,
} from './audit-log-query'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import {
  buildAuditDiffRows,
  formatAuditTimestamp,
  useAuditLabels,
  visibleChangedFields,
  type AuditDiffRow,
} from './audit-log-display'

const DEFAULT_TIMEZONE = 'Europe/Vienna'

function DiffTable({ rows, entityType, timezone }: { rows: AuditDiffRow[]; entityType: string; timezone: string }) {
  const { t } = useTranslation('settings')
  const labels = useAuditLabels()
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 font-medium">{t('auditLogs.sheet.diffTable.field')}</th>
            <th className="px-2 py-1.5 font-medium">{t('auditLogs.sheet.diffTable.before')}</th>
            <th className="px-2 py-1.5 font-medium">{t('auditLogs.sheet.diffTable.after')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.field} className="border-t border-border align-top">
              <td className="px-2 py-1.5 font-medium text-foreground">{labels.field(row.field, entityType)}</td>
              <td className="px-2 py-1.5 break-words text-muted-foreground">{labels.value(row.before, { entityType, field: row.field, timezone })}</td>
              <td className="px-2 py-1.5 break-words text-foreground">{labels.value(row.after, { entityType, field: row.field, timezone })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function JsonViewer({ data }: { data: unknown }) {
  const { t } = useTranslation('settings')
  if (data === null || data === undefined) {
    return <span className="text-xs text-muted-foreground italic">{t('auditLogs.jsonNone')}</span>
  }

  const formatted = typeof data === 'string' ? data : JSON.stringify(data, null, 2)

  return (
    <pre className="p-3 bg-foreground text-background rounded-md text-xs font-mono overflow-auto max-h-[350px] leading-relaxed select-text">
      <code>{formatted}</code>
    </pre>
  )
}

function SelectedLogChanges({ log, timezone }: { log: AuditLog; timezone: string }) {
  const { t } = useTranslation('settings')
  const { rows, technical } = buildAuditDiffRows(log)
  return (
    <div className="space-y-3">
      <span className="text-xs font-semibold text-foreground">{t('auditLogs.sheet.modifiedFields')}</span>
      {rows.length > 0 ? (
        <DiffTable rows={rows} entityType={log.entityType} timezone={timezone} />
      ) : (
        <p className="text-xs text-muted-foreground">{t('auditLogs.sheet.noVisibleChanges')}</p>
      )}
      {technical.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer py-2 text-muted-foreground max-sm:min-h-11">
            {t('auditLogs.sheet.technicalFields', { count: technical.length })}
          </summary>
          <DiffTable rows={technical} entityType={log.entityType} timezone={timezone} />
        </details>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer py-2 text-muted-foreground max-sm:min-h-11">
          {t('auditLogs.sheet.rawData')}
        </summary>
        <Tabs defaultValue="diff" className="w-full">
          <TabsList className="grid grid-cols-3 w-full">
            <TabsTrigger value="diff">{t('auditLogs.sheet.tabs.diff')}</TabsTrigger>
            <TabsTrigger value="before">{t('auditLogs.sheet.tabs.before')}</TabsTrigger>
            <TabsTrigger value="after">{t('auditLogs.sheet.tabs.after')}</TabsTrigger>
          </TabsList>
          <TabsContent value="diff" className="pt-2">
            <JsonViewer data={log.diff} />
          </TabsContent>
          <TabsContent value="before" className="pt-2">
            <JsonViewer data={log.before} />
          </TabsContent>
          <TabsContent value="after" className="pt-2">
            <JsonViewer data={log.after} />
          </TabsContent>
        </Tabs>
      </details>
    </div>
  )
}

export function AuditLogsTab() {
  const { t } = useTranslation('settings')
  const labels = useAuditLabels()
  const [searchParams] = useSearchParams()
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 20 })
  const [selectedLog, setSelectedLog] = React.useState<AuditLog | null>(null)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const { data: workshopSettings } = useWorkshopSettings()
  const timezone = workshopSettings?.timezone ?? DEFAULT_TIMEZONE
  const filters = readAuditFilters(queryParams.filters)
  const { setColumnFilters } = tableState

  // Deep links (`?auditEntityType=…&auditEntityId=…`) seed the filters once; from then on the filters live in the URL.
  const seededFromLink = React.useRef(false)
  React.useEffect(() => {
    if (seededFromLink.current) return
    seededFromLink.current = true
    const entityType = searchParams.get('auditEntityType')
    const entityId = searchParams.get('auditEntityId')
    if (!entityType && !entityId) return
    setColumnFilters((previous) => {
      const withType = entityType ? withAuditFilter(previous, 'entityType', entityType) : previous
      return entityId ? withAuditFilter(withType, 'entityId', entityId) : withType
    })
  }, [searchParams, setColumnFilters])

  const setFilter = React.useCallback(
    (id: keyof AuditFilterValues, value: string) => {
      setColumnFilters((previous) => withAuditFilter(previous, id, value))
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [setColumnFilters, setPagination],
  )

  const applyPreset = React.useCallback(
    (preset: AuditRangePreset) => {
      const range = auditPresetRange(preset, new Date(), timezone)
      setColumnFilters((previous) => withAuditFilter(withAuditFilter(previous, 'from', range.from), 'to', range.to))
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [setColumnFilters, setPagination, timezone],
  )

  const { data: responseData, isLoading, isError, refetch } = useAuditLogs(
    buildAuditLogQuery(queryParams, filters, timezone),
  )
  const { data: entityTypes } = useAuditEntityTypes()
  const { data: members } = useTenantMembers({ limit: 100, includeInactive: true })

  const logs = React.useMemo(() => responseData?.data ?? [], [responseData?.data])
  const pageCount = Math.max(1, responseData?.meta.totalPages ?? 1)

  const handleRowClick = React.useCallback((log: AuditLog) => {
    setSelectedLog(log)
    setDetailOpen(true)
  }, [])

  const columns = React.useMemo<ColumnDef<AuditLog>[]>(
    () => [
      {
        accessorKey: 'occurredAt',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('auditLogs.columns.timestamp')} />,
        cell: ({ row }) => {
          return (
            <span className="text-xs font-medium text-foreground">
              {formatAuditTimestamp(row.original.occurredAt, timezone)}
            </span>
          )
        },
      },
      {
        accessorKey: 'action',
        meta: { mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('auditLogs.columns.action')} />,
        cell: ({ row }) => <StatusBadge status={row.original.action} />,
      },
      {
        accessorKey: 'entityType',
        meta: { mobile: 'trailing' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('auditLogs.columns.entityType')} />,
        cell: ({ row }) => (
          <AuditEntityTypeBadge entityType={row.original.entityType} className="font-semibold text-foreground bg-muted/50" />
        ),
      },
      {
        accessorKey: 'entityId',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('auditLogs.columns.entityId')} />,
        cell: ({ row }) => <AuditEntityCell log={row.original} />,
      },
      {
        id: 'actor',
        header: t('auditLogs.columns.actor'),
        cell: ({ row }) => {
          const name = row.original.actorName
          const userId = row.original.actorUserId
          const actorType = row.original.actorType
          return (
            <div className="flex items-center gap-1.5 text-xs text-foreground">
              {actorType === 'USER' ? (
                <User className="h-3.5 w-3.5 text-info shrink-0" />
              ) : actorType === 'SYSTEM' ? (
                <Server className="h-3.5 w-3.5 text-info shrink-0" />
              ) : (
                <Terminal className="h-3.5 w-3.5 text-warning shrink-0" />
              )}
              <span className="truncate max-w-[160px]" title={name ?? userId ?? labels.actorType(actorType)}>
                {name || userId || labels.actorType(actorType)}
              </span>
            </div>
          )
        },
      },
      {
        accessorKey: 'changedFields',
        header: t('auditLogs.columns.changedFields'),
        cell: ({ row }) => {
          const fields = visibleChangedFields(row.original.changedFields)
          if (fields.length === 0) {
            return <span className="text-xs text-muted-foreground">—</span>
          }
          return (
            <div className="flex flex-wrap gap-1 max-w-[220px]">
              {fields.slice(0, 3).map((field) => (
                <Badge key={field} variant="secondary" className="text-xs px-1.5 py-0">
                  {labels.field(field, row.original.entityType)}
                </Badge>
              ))}
              {fields.length > 3 && (
                <Badge variant="outline" className="text-xs px-1.5 py-0 text-muted-foreground">
                  {t('auditLogs.changedFieldsMore', { count: fields.length - 3 })}
                </Badge>
              )}
            </div>
          )
        },
      },
      {
        id: 'actions',
        cell: ({ row }) => (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground p-1 transition-colors"
            onClick={(e) => {
              e.stopPropagation()
              handleRowClick(row.original)
            }}
            aria-label={t('auditLogs.viewDetailsAria', {
              action: row.original.action,
              entityType: t(`auditLogs.entityTypes.${row.original.entityType}`, { defaultValue: row.original.entityType }),
              entityId: row.original.entityId,
              occurredAt: row.original.occurredAt,
            })}
            title={t('auditLogs.viewDetails')}
          >
            <Eye className="h-4 w-4" />
          </button>
        ),
      },
    ],
    [handleRowClick, labels, t, timezone],
  )

  return (
    <div className="space-y-6">
      <AuditIntegrityStatus />
      <AuditLogFilters
        filters={filters}
        members={members?.data ?? []}
        entityTypes={entityTypes}
        onChange={setFilter}
        onPreset={applyPreset}
      />

      <DataTable
        columns={columns}
        data={logs}
        pageCount={pageCount}
        isLoading={isLoading}
        isError={isError}
        hasUsableData={responseData !== undefined}
        onRetry={() => void refetch()}
        searchPlaceholder={t('auditLogs.searchPlaceholder')}
        setPagination={setPagination}
        rowBehaviour={{ onRowClick: handleRowClick }}
        {...tableState}
      />

      <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {selectedLog && (
            <div className="space-y-6 py-4">
              <SheetHeader>
                <div className="flex items-center gap-2 mb-1">
                  <StatusBadge status={selectedLog.action} />
                  <AuditEntityTypeBadge entityType={selectedLog.entityType} className="font-semibold" />
                </div>
                <SheetTitle className="text-xl">{t('auditLogs.sheet.title')}</SheetTitle>
                <SheetDescription className="font-mono text-xs text-muted-foreground break-all">
                  {t('auditLogs.sheet.targetId', { id: selectedLog.entityId })}
                </SheetDescription>
              </SheetHeader>

              {/* Context Summary Cards */}
              <div className="grid grid-cols-2 gap-3 text-xs bg-muted/50 p-4 rounded-lg border border-border">
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.occurredAt')}</span>
                  <span className="font-medium text-foreground">
                    {formatAuditTimestamp(selectedLog.occurredAt, timezone)}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.actorType')}</span>
                  <span className="font-medium text-foreground">{labels.actorType(selectedLog.actorType)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.actorName')}</span>
                  <span className="font-medium text-foreground truncate block" title={selectedLog.actorName ?? '—'}>
                    {selectedLog.actorName ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.actorRole')}</span>
                  <span className="font-medium text-foreground">{selectedLog.actorRole ?? '—'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.requestId')}</span>
                  <span className="font-mono text-xs text-foreground truncate block" title={selectedLog.requestId ?? '—'}>
                    {selectedLog.requestId ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{t('auditLogs.sheet.sourceIp')}</span>
                  <span className="font-mono text-xs text-foreground truncate block">
                    {selectedLog.source ?? t('auditLogs.sheet.sourceApi')} {selectedLog.ipAddress ? `(${selectedLog.ipAddress})` : ''}
                  </span>
                </div>
              </div>

              {/* Redacted fields alert */}
              {selectedLog.redactedFields && selectedLog.redactedFields.length > 0 && (
                <div className="flex items-start gap-2 p-3 bg-warning/10 border border-warning/30 rounded-md text-warning text-xs">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-warning mt-0.5" />
                  <div>
                    <span className="font-medium">{t('auditLogs.sheet.redactedTitle')}</span>{' '}
                    {selectedLog.redactedFields.map((field) => labels.field(field, selectedLog.entityType)).join(", ")}
                  </div>
                </div>
              )}

              <SelectedLogChanges log={selectedLog} timezone={timezone} />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
