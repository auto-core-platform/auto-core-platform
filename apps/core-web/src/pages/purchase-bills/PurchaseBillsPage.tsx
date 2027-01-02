import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { usePurchaseInvoiceListState } from '@/api/purchase-invoice-list'
import {
    PURCHASE_INVOICE_STATUS_FILTERS,
    purchaseInvoiceDocumentFilter,
    purchaseInvoiceDueFilter,
    purchaseInvoiceStatusFilter,
    purchaseInvoiceVendorFilter,
} from '@/api/purchase-invoice-filters'
import type { PurchaseInvoice } from '@/api/types'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { DataTableStatusQuickFilter } from '@/components/data-table/data-table-status-quick-filter'
import { Button } from '@/components/ui/button'
import { Plus } from 'lucide-react'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTable } from '@/components/data-table/DataTable'
import { usePurchaseBillStatusLabel } from './purchase-bill-status'
import { StatusBadge } from '@/components/status/StatusBadge'
import { PurchaseBillHoldMark } from '@/features/purchase-bills/hold/PurchaseBillHoldMark'
import { MissingGoodsMark } from './MissingGoodsMark'
import { PurchaseBillDocumentMark, WithoutDocumentChip } from './PurchaseBillDocumentListControls'
import { parseLocalDate } from '@/lib/date-utils'
import { DASHBOARD_WIDGET_SOURCE_PURCHASE_BILLS } from '@/features/dashboard-widgets/sources'
import { resolveListSearch } from '@/api/data-table-query'
import { formatCurrency, formatDate } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
    PurchaseBillDeleteDialog,
    type PurchaseBillDeleteTarget,
} from '@/features/purchase-bills/components/PurchaseBillDeleteDialog'
import { usePurchaseInvoiceSummary } from '@/api/purchase-invoice-summary'
import { activeSummaryTile, PurchaseBillSummaryBar, type PurchaseBillSummaryKey } from './PurchaseBillSummaryBar'
import { PurchaseBillDueBadge } from './PurchaseBillDueBadge'
import { DueCsvValues, TotalCsvValues } from './purchase-bill-csv'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { useReviewParam } from '@/features/purchase-bills/e-invoice/review-param'
import { SupplierEInvoiceReviewDialog } from '@/features/purchase-bills/e-invoice/SupplierEInvoiceReviewDialog'
import { EInvoiceReviewChip, SupplierEInvoiceReviewList } from '@/features/purchase-bills/e-invoice/SupplierEInvoiceReviewList'
import { SupplierEInvoiceUploadButton } from '@/features/purchase-bills/e-invoice/SupplierEInvoiceUploadButton'

function withColumnFilter(previous: ColumnFiltersState, id: string, value: string | undefined): ColumnFiltersState {
    const rest = previous.filter((filter) => filter.id !== id)
    return value ? [...rest, { id, value }] : rest
}

export default function PurchaseBillsPage() {
    const { t } = useTranslation('finance')
    const statusLabel = usePurchaseBillStatusLabel()
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const navigate = useNavigate()
    const access = useAccess()
    const canCreate = can(access, 'purchase.invoice.create')
    const canDelete = can(access, 'purchase.invoice.delete')
    const { queryParams, ...tableState } = useDataTableQuery({ 
        defaultPageSize: 10,
        initialSorting: [{ id: 'due_date', desc: false }] 
    })

    const list = usePurchaseInvoiceListState(queryParams)
    const summary = usePurchaseInvoiceSummary({
        vendorId: purchaseInvoiceVendorFilter(queryParams),
        search: resolveListSearch(queryParams, ['vendor_invoice_number'])?.trim() || undefined,
    })
    const activeTile = activeSummaryTile(purchaseInvoiceStatusFilter(queryParams), purchaseInvoiceDueFilter(queryParams))
    const selectSummaryTile = (key: PurchaseBillSummaryKey) => {
        const next = activeTile === key ? undefined : key
        tableState.setColumnFilters((previous) =>
            withColumnFilter(
                withColumnFilter(withColumnFilter(previous, 'eInvoice', undefined), 'status', next ? 'POSTED' : undefined),
                'due',
                next === 'open' ? undefined : next,
            ),
        )
    }
    const data = list.bills
    const review = useReviewParam()
    // Applied value of the chip "E-Rechnung prüfen" (`filter_eInvoice`): received files instead of bills (AUT-4302).
    const isReviewing = queryParams.filters.some((filter) => filter.field === 'eInvoice' && filter.value === 'review')
    const reviewChip = (
        <EInvoiceReviewChip
            active={isReviewing}
            onChange={(active) => tableState.setColumnFilters((previous) => withColumnFilter(previous, 'eInvoice', active ? 'review' : undefined))}
        />
    )
    const [deleteTarget, setDeleteTarget] = useState<PurchaseBillDeleteTarget | null>(null)

    const columns: ColumnDef<PurchaseInvoice>[] = useMemo(() => [
        {
            accessorKey: 'invoice_number',
            meta: { mobile: 'title' },
            enableSorting: false,
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.internalNumber')} />
            ),
            cell: ({ row }) => (
                <div className="font-medium whitespace-nowrap">
                    {row.original.invoice_number ?? t('placeholders.missing', { ns: 'common' })}
                </div>
            ),
        },
        {
            accessorKey: 'vendor_invoice_number',
            meta: {
                mobile: 'additional',
                label: t('columns.billNumber'),
                csv: { parts: [{ id: 'number', header: t('columns.billNumber') }] },
            },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.billNumber')} />
            ),
            cell: ({ row }) => (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium" data-csv-part="number">{row.original.vendor_invoice_number}</span>
                    <PurchaseBillDocumentMark bill={row.original} />
                    <MissingGoodsMark bill={row.original} />
                    <PurchaseBillHoldMark hold={row.original.hold} />
                </div>
            ),
        },
        {
            accessorKey: 'vendor.name',
            meta: { mobile: 'subtitle' },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.vendor')} />
            ),
            cell: ({ row }) => (
                <div>{row.original.vendor?.name ?? t('placeholders.missing', { ns: 'common' })}</div>
            ),
        },
        {
            accessorKey: 'invoice_date',
            meta: { mobile: 'additional', label: t('columns.issueDate') },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.issueDate')} />
            ),
            cell: ({ row }) => {
                const date = parseLocalDate(row.original.invoice_date)
                if (!date) return <div>{t('placeholders.missing', { ns: 'common' })}</div>
                return <div>{formatDate(date)}</div>
            },
        },
        {
            accessorKey: 'due_date',
            meta: {
                mobile: 'additional',
                label: t('columns.dueDate'),
                csv: {
                    parts: [
                        { id: 'due', header: t('columns.dueDate') },
                        { id: 'daysOverdue', header: t('receivables.columns.daysOverdue') },
                    ],
                },
            },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.dueDate')} />
            ),
            cell: ({ row }) => {
                const date = parseLocalDate(row.original.due_date)
                if (!date) return <div>{t('placeholders.missing', { ns: 'common' })}</div>
                return (
                    <div className="flex flex-col items-start gap-1">
                        <span>{formatDate(date)}</span>
                        <PurchaseBillDueBadge bill={row.original} />
                        <DueCsvValues bill={row.original} />
                    </div>
                )
            },
        },
        {
            accessorKey: 'total_amount',
            meta: {
                mobile: 'trailing',
                csv: {
                    parts: [
                        { id: 'net', header: t('columns.netColumn') },
                        { id: 'tax', header: t('purchaseBills.detail.totals.tax') },
                        { id: 'total', header: t('columns.totalAmount') },
                        { id: 'open', header: t('columns.openAmount') },
                        { id: 'currency', header: t('legacyOpenItems.csv.currency') },
                    ],
                },
            },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.totalAmount')} />
            ),
            cell: ({ row }) => {
                const amount = parseFloat(row.original.total_amount)
                return (
                    <div className="text-right font-medium">
                        {formatCurrency(amount)}
                        <TotalCsvValues bill={row.original} />
                    </div>
                )
            },
        },
        {
            accessorKey: 'status',
            // The CSV holds the status alone; the open amount on screen has its own column.
            meta: { mobile: 'status', csv: { parts: [{ id: 'status', header: t('columns.status') }] } },
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title={t('columns.status')} />
            ),
            cell: ({ row }) => {
                if (row.original.status === 'POSTED') {
                    const paid = parseFloat(row.original.paid_amount) > 0
                    return (
                        <div className="flex flex-col items-start gap-1">
                            <span data-csv-part="status">
                                <StatusBadge
                                    status={row.original.status}
                                    label={statusLabel(row.original)}
                                />
                            </span>
                            {paid && (
                                <span className="text-xs text-muted-foreground">
                                    {t('purchaseBills.list.openAmount', { amount: formatCurrency(parseFloat(row.original.open_amount)) })}
                                </span>
                            )}
                        </div>
                    )
                }
                return (
                    <span data-csv-part="status">
                        <StatusBadge status={row.original.status} />
                    </span>
                )
            },
        },
    ], [t, statusLabel])

    const handleRowClick = (invoice: PurchaseInvoice) => {
        navigate(`/purchase-bills/${invoice.id}`)
    }

    return (
        <>
            <div className={PAGE_HEADER_ROW}>
                <div className="min-w-0 max-sm:w-full">
                    <h1 className="text-2xl font-semibold tracking-tight">{t('purchaseBills.list.title')}</h1>
                    <ListSiteScopeNote />
                </div>
                {canCreate && (
                    <div className="flex flex-wrap items-center gap-2">
                        <SupplierEInvoiceUploadButton />
                        <Button asChild>
                            <Link to="/purchase-bills/new">
                                <Plus className="mr-2 h-4 w-4" /> {t('purchaseBills.list.create')}
                            </Link>
                        </Button>
                    </div>
                )}
            </div>

            <PurchaseBillSummaryBar
                summary={summary.data}
                isError={summary.isError}
                active={activeTile}
                onSelect={selectSummaryTile}
            />

            {isReviewing ? (
                <div className="space-y-4">
                    {reviewChip}
                    <SupplierEInvoiceReviewList />
                </div>
            ) : (
                <DataTable
                    columns={columns}
                    data={data}
                    saveViewTitle={t('purchaseBills.list.saveViewTitle')}
                    dashboardSource={DASHBOARD_WIDGET_SOURCE_PURCHASE_BILLS}
                    {...list.tableProps}
                    toolbarFilters={
                        <div className="flex flex-wrap items-center gap-2">
                            <DataTableStatusQuickFilter
                                statuses={PURCHASE_INVOICE_STATUS_FILTERS}
                                active={purchaseInvoiceStatusFilter(queryParams)}
                                onChange={(status) => tableState.setColumnFilters((previous) => withColumnFilter(withColumnFilter(previous, 'due', undefined), 'status', status))}
                            />
                            <WithoutDocumentChip
                                active={purchaseInvoiceDocumentFilter(queryParams)}
                                onChange={(value) => tableState.setColumnFilters((previous) => withColumnFilter(previous, 'document', value))}
                            />
                            {reviewChip}
                            <VendorCombobox
                                value={purchaseInvoiceVendorFilter(queryParams)}
                                clearLabel={t('purchaseBills.list.vendorFilterAll')}
                                onChange={(vendorId) => tableState.setColumnFilters((previous) => withColumnFilter(previous, 'vendorId', vendorId))}
                                onClear={() => tableState.setColumnFilters((previous) => withColumnFilter(previous, 'vendorId', undefined))}
                            />
                        </div>
                    }
                    rowBehaviour={{
                      onRowClick: handleRowClick,
                      getRowContextActions: (row) =>
                        row.status === 'DRAFT' && canDelete
                          ? [
                              {
                                label: t('actions.delete'),
                                onClick: () => setDeleteTarget({
                                  id: row.id,
                                  number: row.vendor_invoice_number,
                                  vendorName: row.vendor?.name,
                                  amount: parseFloat(row.total_amount),
                                  hasEInvoice: Boolean(row.supplier_e_invoice_receipt_id),
                                }),
                                destructive: true,
                              },
                            ]
                          : [],
                    }}
                    {...tableState}
                />
            )}
            <PurchaseBillDeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} />
            <SupplierEInvoiceReviewDialog receiptId={review.reviewId} onClose={review.closeReview} />
        </>
    )
}
