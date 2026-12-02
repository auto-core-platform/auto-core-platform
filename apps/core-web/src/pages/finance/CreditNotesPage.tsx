import { useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { creditNoteDetailQueryOptions, useCreditNotes } from '@/api/useCreditNotes'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useAuthSession } from '@/api/auth-session'
import { createCreditNotePrintAction, creditNoteToActionRecord } from '@/features/actions/credit-note-row-actions'
import { toDataTableContextActions } from '@/features/actions/entity-action'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PAGE_HEADER_ROW } from '@/lib/page-header'

const EMPTY_CREDIT_NOTES: CreditNoteResponseDto[] = []

const formatDate = (value: string) => formatDateShort(value)

export default function CreditNotesPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
    initialSorting: [{ id: 'date', desc: true }],
  })

  const { data: responseData, isLoading } = useCreditNotes({
    page: queryParams.page,
    limit: queryParams.pageSize,
    search: queryParams.search,
  })

  const data = responseData?.data ?? EMPTY_CREDIT_NOTES
  const pageCount = responseData?.meta?.pageCount ?? 1
  const role = useAuthSession().data?.activeRole
  const pdf = usePdfDownload()
  const definitions = useMemo(() => [createCreditNotePrintAction(t)], [t])
  const records = useMemo(() => data.map((note) => creditNoteToActionRecord(note, role)), [data, role])
  const runContext = { t, generateAndDownload: pdf.download }
  const enabledDefinitions = pdf.isLoading ? [] : definitions
  useRegistryRowShortcuts({ role, definitions: enabledDefinitions, runContext, records })


  const columns: ColumnDef<CreditNoteResponseDto>[] = useMemo(
    () => [
      {
        accessorKey: 'creditNumber',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.creditNumber')} />
        ),
        cell: ({ row }) => (
          <div className="font-medium">
            {row.original.creditNumber ??
              t('shared.draftLabel', { id: row.original.id.slice(0, 8) })}
          </div>
        ),
      },
      {
        accessorKey: 'date',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.date')} />
        ),
        cell: ({ row }) => <div>{formatDate(row.original.date)}</div>,
      },
      {
        accessorKey: 'reason',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.reason')} />
        ),
        cell: ({ row }) => (
          <div className="max-w-[320px] truncate">{row.original.reason}</div>
        ),
      },
      {
        accessorKey: 'totalGross',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.total')} />
        ),
        cell: ({ row }) => (
          <div className="text-right font-medium">
            {formatCurrency(Number(row.original.totalGross))}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.status')} />
        ),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
    ],
    [t],
  )

  return (
    <>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('creditNotes.list.title')}</h1>
        </div>
        <Button variant="outline" asChild>
          <Link to={APP_ROUTE_PATHS.salesInvoices}>{t('creditNotes.list.openSalesInvoices')}</Link>
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={data}
        pageCount={pageCount}
        isLoading={isLoading}
        rowBehaviour={{
          getRowContextActions: (row) => {
            const record = creditNoteToActionRecord(row, role)
            return toDataTableContextActions(enabledDefinitions, role, record, runContext)
              .map(({ onClick, ...action }) => ({ ...action, onClick: () => onClick(record) }))
          },
          onRowClick: (row) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', row.id)),
          onRowPrefetch: (row) => {
            if (canReadCreditNotes(role)) {
              scheduleDetailPrefetch(queryClient, creditNoteDetailQueryOptions(row.id))
            }
          },
        }}
        {...tableState}
      />
    </>
  )
}
