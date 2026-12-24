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
import { creditNoteStatusLabel } from './credit-note-status-label'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { CreditNoteRequestsQueue } from './CreditNoteRequestsQueue'
import { creditNoteDisplayTitle } from './credit-note-title'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DASHBOARD_WIDGET_SOURCE_CREDIT_NOTES } from '@/features/dashboard-widgets/sources'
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

/** The number, or a dash with the draft title (wrapping) below it while the note has no number yet. */
function CreditNoteNumberCell({
  t,
  creditNumber,
  title,
}: {
  t: TFunction<'finance'>
  creditNumber: string | null | undefined
  title: string
}) {
  if (creditNumber) return <div className="font-medium">{creditNumber}</div>
  return (
    <div>
      <div className="font-medium">{t('placeholders.missing', { ns: 'common' })}</div>
      <div className="whitespace-normal break-words text-xs text-muted-foreground">{title}</div>
    </div>
  )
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
          <CreditNoteNumberCell
            t={t}
            creditNumber={row.original.creditNumber}
            title={creditNoteDisplayTitle(t, {
              creditNumber: row.original.creditNumber,
              invoiceNumber: row.original.originalInvoiceNumber,
              customerName: row.original.customerName,
              status: row.original.status,
            })}
          />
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
        cell: ({ row }) => (
          <StatusBadge status={row.original.status} label={creditNoteStatusLabel(t, row.original.status)} />
        ),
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

function useCreditNoteRowActions(t: TFunction<'finance'>, notes: CreditNoteResponseDto[]) {
  const access = useAccess()
  const pdf = usePdfDownload()
  const definitions = useMemo(() => [createCreditNotePrintAction(t)], [t])
  const records = useMemo(() => notes.map((note) => creditNoteToActionRecord(note, access)), [notes, access])
  const runContext = { t, generateAndDownload: pdf.download }
  const enabledDefinitions = pdf.isLoading ? [] : definitions
  useRegistryRowShortcuts({ access, definitions: enabledDefinitions, runContext, records })
  return useCreditNoteRowBehaviour({ access, definitions: enabledDefinitions, runContext })
}

function CreditNoteCreateEntry({ t }: { t: TFunction<'finance'> }) {
  const navigate = useNavigate()
  const access = useAccess()
  const createAction = useMemo(() => createCreditNoteListActions(t).create, [t])
  const { open, onOpenChange } = useActionDialogParam(ENTITY_ACTION_IDS.creditNoteCreate)
  return (
    <>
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
            runContext={{ onOpenCreate: () => onOpenChange(true) }}
            access={access}
            variant="default"
          />
        </div>
      </div>
      <CreditNoteInvoicePickerDialog
        open={open}
        onOpenChange={onOpenChange}
        onCreated={(id) => navigate(APP_ROUTE_PATHS.creditNoteDetail.replace(':id', id))}
      />
    </>
  )
}

export default function CreditNotesPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 10,
    initialSorting: [{ id: 'date', desc: true }],
  })
  const list = useCreditNoteListState(queryParams)
  const draftCount = useCreditNoteDraftCount()
  const columns = useCreditNoteColumns(t)
  const rowBehaviour = useCreditNoteRowActions(t, list.notes)

  return (
    <>
      <CreditNoteCreateEntry t={t} />
      <CreditNoteRequestsQueue />
      <DataTable
        columns={columns}
        data={list.notes}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_CREDIT_NOTES}
        {...list.tableProps}
        toolbarFilters={
          <DataTableStatusQuickFilter
            statuses={CREDIT_NOTE_STATUS_FILTERS}
            labels={{ REVERSED: t('creditNotes.reversal.status') }}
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
