import { useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { creditNoteDetailQueryOptions } from '@/api/useCreditNotes'
import { useCreditNoteDraftCount, useCreditNoteListState } from '@/api/credit-note-list'
import { CREDIT_NOTE_STATUS_FILTERS, creditNoteStatusFilter } from '@/api/credit-note-status-filter'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useAccess } from '@/access/use-access'
import { createCreditNotePrintAction, creditNoteToActionRecord } from '@/features/actions/credit-note-row-actions'
import { toDataTableContextActions } from '@/features/actions/entity-action'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableStatusQuickFilter } from '@/components/data-table/data-table-status-quick-filter'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PAGE_HEADER_ROW } from '@/lib/page-header'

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

  const list = useCreditNoteListState(queryParams)
  const draftCount = useCreditNoteDraftCount()
  const data = list.notes
  const access = useAccess()
  const pdf = usePdfDownload()
  const definitions = useMemo(() => [createCreditNotePrintAction(t)], [t])
  const records = useMemo(() => data.map((note) => creditNoteToActionRecord(note, access)), [data, access])
  const runContext = { t, generateAndDownload: pdf.download }
  const enabledDefinitions = pdf.isLoading ? [] : definitions
  useRegistryRowShortcuts({ access, definitions: enabledDefinitions, runContext, records })


  const columns: ColumnDef<CreditNoteResponseDto>[] = useMemo(
    () => [
      {
        accessorKey: 'creditNumber',
        meta: { mobile: 'title' },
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
        id: 'customerName',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.creditCustomer')} />
        ),
        enableSorting: false,
        meta: { mobile: 'subtitle' },
        cell: ({ row }) => (
          <div className="max-w-[220px] truncate">{row.original.customerName ?? '–'}</div>
        ),
      },
      {
        id: 'originalInvoice',
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.creditInvoice')} />
        ),
        enableSorting: false,
        meta: { mobile: 'details' },
        cell: ({ row }) =>
          row.original.originalInvoiceNumber ? (
            <Link
              to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', row.original.originalInvoiceId)}
              className="inline-flex min-h-11 items-center whitespace-nowrap text-primary underline-offset-4 hover:underline"
              onClick={(event) => event.stopPropagation()}
            >
              {row.original.originalInvoiceNumber}
            </Link>
          ) : (
            '–'
          ),
      },
      {
        accessorKey: 'date',
        meta: { mobile: 'additional' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.date')} />
        ),
        cell: ({ row }) => <div>{formatDate(row.original.date)}</div>,
      },
      {
        accessorKey: 'reason',
        meta: { mobile: 'additional' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.reason')} />
        ),
        cell: ({ row }) => (
          <div className="max-w-[320px] truncate">{row.original.reason}</div>
        ),
      },
      {
        accessorKey: 'totalGross',
        meta: { mobile: 'trailing', numeric: true },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.total')} />
        ),
        cell: ({ row }) => (
          <div className="font-medium">
            {formatCurrency(Number(row.original.totalGross))}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status' },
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
        {...list.tableProps}
        toolbarFilters={
          <DataTableStatusQuickFilter
            statuses={CREDIT_NOTE_STATUS_FILTERS}
            active={creditNoteStatusFilter(queryParams)}
            counts={draftCount === undefined ? undefined : { DRAFT: draftCount }}
            onChange={(status) =>
              tableState.setColumnFilters((previous) => [
                ...previous.filter((filter) => filter.id !== 'status'),
                ...(status ? [{ id: 'status', value: status }] : []),
              ])
            }
          />
        }
        rowBehaviour={{
          getRowContextActions: (row) => {
            const record = creditNoteToActionRecord(row, access)
            return toDataTableContextActions(enabledDefinitions, access, record, runContext)
              .map(({ onClick, ...action }) => ({ ...action, onClick: () => onClick(record) }))
          },
          onRowClick: (row) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', row.id)),
          onRowPrefetch: (row) => {
            if (canReadCreditNotes(access)) {
              scheduleDetailPrefetch(queryClient, creditNoteDetailQueryOptions(row.id))
            }
          },
        }}
        {...tableState}
      />
    </>
  )
}
