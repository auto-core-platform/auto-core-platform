import { useEffect, useMemo } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { creditNoteDetailQueryOptions } from '@/api/useCreditNotes'
import { useCreditNoteDraftCount, useCreditNoteListState } from '@/api/credit-note-list'
import { CREDIT_NOTE_STATUS_FILTERS, creditNoteStatusFilter } from '@/api/credit-note-status-filter'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useAccess } from '@/access/use-access'
import { createCreditNoteListActions, createCreditNotePrintAction, creditNoteToActionRecord, type CreditNoteRowActionContext } from '@/features/actions/credit-note-row-actions'
import { ENTITY_ACTION_IDS, toDataTableContextActions } from '@/features/actions/entity-action'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'
import { canReadCreditNotes } from '@/lib/credit-note-quantity'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { CreditNoteInvoicePickerDialog } from '@/components/finance/credit-note-invoice-picker-dialog'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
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

function withStatusFilter(previous: ColumnFiltersState, status: string | undefined): ColumnFiltersState {
  const rest = previous.filter((filter) => filter.id !== 'status')
  return status ? [...rest, { id: 'status', value: status }] : rest
}

function prefetchDetail(queryClient: QueryClient, access: ReturnType<typeof useAccess>, id: string) {
  if (!canReadCreditNotes(access)) return
  scheduleDetailPrefetch(queryClient, creditNoteDetailQueryOptions(id))
}

function useCreditNoteColumns(t: TFunction<'finance'>) {
  return useMemo<ColumnDef<CreditNoteResponseDto>[]>(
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
        accessorKey: 'date',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t('columns.date')} />
        ),
        cell: ({ row }) => <div>{formatDate(row.original.date)}</div>,
      },
      {
        accessorKey: 'reason',
        meta: { mobile: 'details' },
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
}

type RowBehaviourInput = {
  access: ReturnType<typeof useAccess>
  definitions: ReturnType<typeof createCreditNotePrintAction>[]
  runContext: CreditNoteRowActionContext
}

function useCreditNoteRowBehaviour({ access, definitions, runContext }: RowBehaviourInput) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return {
    getRowContextActions: (row: CreditNoteResponseDto) => {
      const record = creditNoteToActionRecord(row, access)
      return toDataTableContextActions(definitions, access, record, runContext)
        .map(({ onClick, ...action }) => ({ ...action, onClick: () => onClick(record) }))
    },
    onRowClick: (row: CreditNoteResponseDto) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', row.id)),
    onRowPrefetch: (row: CreditNoteResponseDto) => prefetchDetail(queryClient, access, row.id),
  }
}

function CreditNoteListHeader({ t, createAction, access, onOpenCreate }: {
  t: TFunction<'finance'>
  createAction: ReturnType<typeof createCreditNoteListActions>['create']
  access: ReturnType<typeof useAccess>
  onOpenCreate: () => void
}) {
  return (
    <div className={PAGE_HEADER_ROW}>
      <div className="min-w-0 max-sm:w-full">
        <h1 className="text-2xl font-semibold tracking-tight">{t('creditNotes.list.title')}</h1>
      </div>
      <div className="flex gap-2 max-sm:w-full max-sm:flex-col">
        <Button variant="outline" asChild>
          <Link to={APP_ROUTE_PATHS.salesInvoices}>{t('creditNotes.list.openSalesInvoices')}</Link>
        </Button>
        <RegistryActionButton
          action={createAction}
          record={{}}
          runContext={{ onOpenCreate }}
          access={access}
          variant="default"
        />
      </div>
    </div>
  )
}

export default function CreditNotesPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const navigate = useNavigate()
  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
    initialSorting: [{ id: 'date', desc: true }],
  })

  const list = useCreditNoteListState(queryParams)
  const draftCount = useCreditNoteDraftCount()
  const data = list.notes
  const access = useAccess()
  const pdf = usePdfDownload()
  const listActions = useMemo(() => createCreditNoteListActions(t), [t])
  const { open: isCreateOpen, onOpenChange: setCreateOpen } = useActionDialogParam(ENTITY_ACTION_IDS.creditNoteCreate)
  const definitions = useMemo(() => [createCreditNotePrintAction(t)], [t])
  const records = useMemo(() => data.map((note) => creditNoteToActionRecord(note, access)), [data, access])
  const runContext = { t, generateAndDownload: pdf.download }
  const enabledDefinitions = pdf.isLoading ? [] : definitions
  useRegistryRowShortcuts({ access, definitions: enabledDefinitions, runContext, records })


  const columns = useCreditNoteColumns(t)
  const rowBehaviour = useCreditNoteRowBehaviour({ access, definitions: enabledDefinitions, runContext })

  return (
    <>
      <CreditNoteListHeader
        t={t}
        createAction={listActions.create}
        access={access}
        onOpenCreate={() => setCreateOpen(true)}
      />

      <CreditNoteInvoicePickerDialog
        open={isCreateOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', id))}
      />

      <DataTable
        columns={columns}
        data={data}
        {...list.tableProps}
        toolbarFilters={
          <DataTableStatusQuickFilter
            statuses={CREDIT_NOTE_STATUS_FILTERS}
            active={creditNoteStatusFilter(queryParams)}
            counts={draftCount === undefined ? undefined : { DRAFT: draftCount }}
            onChange={(status) => tableState.setColumnFilters((previous) => withStatusFilter(previous, status))}
          />
        }
        rowBehaviour={rowBehaviour}
        {...tableState}
      />
    </>
  )
}
