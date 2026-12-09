import type { Access } from '@/access/access'
import { useEffect, type MouseEvent, type ReactElement } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useIsMobile } from '@/hooks/use-mobile'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ReportLoadError } from '@/components/vehicle-stock/ReportLoadError'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fetchAllVehicleStockAgeRows, fetchAllVehicleStockMarginRows, useVehicleStockAgeReport, useVehicleStockMarginReport, type VehicleStockAgeBucket, type VehicleStockAgeReportFilters, type VehicleStockMarginReportFilters, type VehicleStockMarginReportResponse, type VehicleStockAgeReportRow, type VehicleStockMarginReportRow } from '@/api/vehicle-stock'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { INFINITE_LIST_ROW_CAP } from '@/lib/infinite-list-query'
import { toast } from 'sonner'
import { formatCurrency, formatDate, formatNumber, formatPercent } from '@/lib/format'
import type { TFunction } from 'i18next'
import { useVehicleStockReportsUrlState } from './use-vehicle-stock-reports-url-state'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishVehicleStockReportsRecord } from '@/features/actions/vehicle-stock-reports-palette-state'
import { useVehicleStockReportsActions } from '@/features/actions/use-vehicle-stock-reports-actions'
import {
  VEHICLE_STOCK_REPORT_AGE_BUCKETS,
  type VehicleStockReportTab,
  type VehicleStockReportsActionContext,
  type VehicleStockReportsActionRecord,
} from '@/features/actions/vehicle-stock-reports-actions'

type ReportTab = VehicleStockReportTab

type ReportsTranslate = TFunction<'vehicleStock'>

function csvAmount(value: string | null): string {
  return value ? value.replace('.', ',') : ''
}

function inventoryRoleLabel(role: string, t: ReportsTranslate) {
  if (role === 'USED' || role === 'NEW' || role === 'DEMO') {
    return t(`reports.roles.${role}`)
  }
  return role
}

function marginTaxLabel(marginTaxed: boolean, t: ReportsTranslate) {
  return marginTaxed ? t('reports.taxMode.margin') : t('reports.taxMode.standard')
}

export function serializeStockAgeCsv(rows: VehicleStockAgeReportRow[], t: ReportsTranslate): string {
  const header = [
    t('reports.csvAge.make'),
    t('reports.csvAge.model'),
    t('reports.csvAge.year'),
    t('reports.csvAge.vin'),
    t('reports.csvAge.plate'),
    t('reports.csvAge.role'),
    t('reports.csvAge.status'),
    t('reports.csvAge.daysInStock'),
    t('reports.csvAge.costBasisEur'),
    t('reports.csvAge.askingPriceEur'),
    t('reports.csvAge.calcProfitEur'),
    t('reports.csvAge.location'),
  ]
  const body = rows.map((row) => [
    row.make, row.model, String(row.year), row.vin ?? '', row.plate ?? '', inventoryRoleLabel(row.inventory_role, t),
    row.stock_status ?? '', row.days_in_stock === null ? '' : String(row.days_in_stock),
    csvAmount(row.cost_basis), csvAmount(row.asking_price), csvAmount(row.calculated_profit), row.location ?? '',
  ])
  return serializeCsv([header, ...body])
}

export function serializeMarginCsv(rows: VehicleStockMarginReportRow[], t: ReportsTranslate): string {
  const header = [
    t('reports.csvMargin.invoiceDate'),
    t('reports.csvMargin.saleNumber'),
    t('reports.csvMargin.make'),
    t('reports.csvMargin.model'),
    t('reports.csvMargin.year'),
    t('reports.csvMargin.role'),
    t('reports.csvMargin.netSaleEur'),
    t('reports.csvMargin.costBasisEur'),
    t('reports.csvMargin.grossMarginEur'),
    t('reports.csvMargin.grossMarginPercent'),
    t('reports.csvMargin.daysToSell'),
    t('reports.csvMargin.marginTaxation'),
  ]
  const body = rows.map((row) => [
    formatDate(row.invoice_date), row.sale_number, row.make, row.model,
    String(row.year), inventoryRoleLabel(row.inventory_role, t), csvAmount(row.sale_price),
    csvAmount(row.cost_basis_snapshot), csvAmount(row.gross_margin_eur),
    csvAmount(row.gross_margin_percent), row.days_to_sell === null ? '' : String(row.days_to_sell),
    marginTaxLabel(row.margin_taxed, t),
  ])
  return serializeCsv([header, ...body])
}

type AgeExportFilters = Omit<VehicleStockAgeReportFilters, 'page' | 'limit'>
type MarginExportFilters = Omit<VehicleStockMarginReportFilters, 'page' | 'limit'>

/** Exports every page of the active report with the same filters (AUT-1719), not just the rendered one. */
async function exportReportCsv(
  tab: ReportTab,
  ageFilters: AgeExportFilters,
  marginFilters: MarginExportFilters,
  t: ReportsTranslate,
) {
  try {
    const max = formatNumber(INFINITE_LIST_ROW_CAP)
    if (tab === 'age') {
      const { rows, capped } = await fetchAllVehicleStockAgeRows(ageFilters, INFINITE_LIST_ROW_CAP)
      downloadCsv(serializeStockAgeCsv(rows, t), t('reports.csvAgeFilename'))
      if (capped) toast.warning(t('reports.exportCapped', { max }))
    } else {
      const { rows, capped } = await fetchAllVehicleStockMarginRows(marginFilters, INFINITE_LIST_ROW_CAP)
      downloadCsv(serializeMarginCsv(rows, t), t('reports.csvMarginFilename'))
      if (capped) toast.warning(t('reports.exportCapped', { max }))
    }
  } catch {
    toast.error(t('reports.exportFailed'))
  }
}

type ReportActions = ReturnType<typeof useVehicleStockReportsActions>['actions']

function AgeBucketButtons({ actions, record, runContext, access, bucket, summary, failed, emDash }: {
  actions: ReportActions['buckets']
  record: VehicleStockReportsActionRecord
  runContext: VehicleStockReportsActionContext
  access: Access
  bucket: string
  summary: { over_90_count: number; bucket_counts: Record<string, number> } | undefined
  failed: boolean
  emDash: string
}) {
  return actions.map((action, index) => {
    const value = VEHICLE_STOCK_REPORT_AGE_BUCKETS[index]
    const count = failed ? emDash : value === 'over_90' ? summary?.over_90_count ?? 0 : summary?.bucket_counts[value] ?? 0
    return (
      <RegistryActionButton key={value} action={action} record={record} runContext={runContext} access={access} showIcon={false} size="sm" variant={bucket === value ? 'default' : 'outline'} label={`${action.label} (${count})`} />
    )
  })
}

function calcProfitSummary(report: { summary: { page_calculated_profit_total: string } } | undefined, t: ReportsTranslate, formatMoney: (value: string | null) => string): string {
  return t('reports.calcProfitSummary', { amount: formatMoney(report?.summary.page_calculated_profit_total ?? '0.00') })
}

function askingPriceCell(row: VehicleStockAgeReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string): ReportCell {
  const text = formatMoney(row.asking_price)
  return row.asking_price_source ? { text, title: t(`reports.askingSource.${row.asking_price_source}`) } : text
}

function ageCard(row: VehicleStockAgeReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string): ReportCard {
  return {
    title: `${row.make} ${row.model} (${row.year})`,
    subtitle: [row.plate ?? row.vin, row.location].filter(Boolean).join(' · ') || emDash,
    trailing: row.days_in_stock === null ? t('reports.dateMissing') : t('reports.daysUnit', { count: row.days_in_stock }),
    trailingSub: formatMoney(row.cost_basis),
    detail: `${t('reports.ageTable.askingPrice')} ${formatMoney(row.asking_price)} · ${t('reports.ageTable.calcProfit')} ${formatMoney(row.calculated_profit)}`,
    detailTitle: row.asking_price_source ? t(`reports.askingSource.${row.asking_price_source}`) : undefined,
  }
}

type AgeTotals = NonNullable<ReturnType<typeof useVehicleStockAgeReport>['data']>['summary']['totals']

function AgeTotalsCard({ totals, t, formatMoney, emDash }: {
  totals: AgeTotals | undefined
  t: ReportsTranslate
  formatMoney: (value: string | null) => string
  emDash: string
}) {
  const share = totals?.over_90_share_percent
  const over90 = totals
    ? t('reports.ageTotals.over90Detail', {
        count: totals.over_90_count,
        cost: formatMoney(totals.over_90_cost_basis),
        share: share === null || share === undefined ? emDash : formatPercent(share, { maximumFractionDigits: 1 }),
      })
    : emDash
  const avg = totals?.average_days_in_stock
  return (
    <Card><CardContent role="group" aria-label={t('reports.ageTotals.aria')} className="flex flex-wrap gap-x-8 gap-y-2 py-4 text-sm">
      <span>{t('reports.ageTotals.vehicles')}: <strong>{totals ? totals.count : emDash}</strong></span>
      <span>{t('reports.ageTotals.stockValue')}: <strong>{formatMoney(totals?.cost_basis ?? null)}</strong></span>
      <span>{t('reports.ageTotals.avgDays')}: <strong>{avg === null || avg === undefined ? emDash : t('reports.daysUnit', { count: Math.round(avg) })}</strong></span>
      <span>{t('reports.ageTotals.over90')}: <strong>{over90}</strong></span>
    </CardContent></Card>
  )
}

function buildAgeExportFilters(bucket: string, inventoryRole: string, stockStatus: string): AgeExportFilters {
  return {
    ...(bucket !== 'ALL' ? { bucket: bucket as VehicleStockAgeBucket } : {}),
    ...(inventoryRole !== 'ALL' ? { inventory_role: inventoryRole } : {}),
    ...(stockStatus !== 'ALL' ? { stock_status: stockStatus } : {}),
  }
}

function ageRowCells(row: VehicleStockAgeReportRow, t: ReportsTranslate, formatMoney: MoneyFormatter, emDash: string): ReportCell[] {
  return [
    `${row.make} ${row.model} (${row.year})`, row.vin ?? emDash, row.plate ?? emDash,
    inventoryRoleLabel(row.inventory_role, t), row.stock_status ? t(`reports.stockStatus.${row.stock_status}`, { defaultValue: row.stock_status }) : emDash,
    row.days_in_stock === null ? t('reports.dateMissing') : t('reports.daysUnit', { count: row.days_in_stock }),
    formatMoney(row.cost_basis),
    askingPriceCell(row, t, formatMoney),
    formatMoney(row.calculated_profit), row.location ?? emDash,
  ]
}

function marginPercentLabel(row: VehicleStockMarginReportRow, emDash: string) {
  return row.gross_margin_percent === null ? emDash : formatPercent(Number(row.gross_margin_percent), { maximumFractionDigits: 2 })
}

function marginRowCells(row: VehicleStockMarginReportRow, t: ReportsTranslate, formatMoney: MoneyFormatter, emDash: string): ReportCell[] {
  return [
    formatDate(row.invoice_date),
    <ReportLink key="sale" to={`/vehicle-stock/sales/${row.id}`}>{row.sale_number}</ReportLink>,
    row.buyer_name,
    <ReportLink key="vehicle" to={`/vehicle-stock/${row.vehicle_id}`}>{`${row.make} ${row.model} (${row.year})`}</ReportLink>,
    row.invoice_number
      ? <ReportLink key="invoice" to={`/sales/invoices/${row.invoice_id}`}>{row.invoice_number}</ReportLink>
      : emDash,
    inventoryRoleLabel(row.inventory_role, t),
    formatMoney(row.sale_price), formatMoney(row.cost_basis_snapshot),
    formatMoney(row.gross_margin_eur), marginPercentLabel(row, emDash),
    row.days_to_sell === null ? emDash : t('reports.daysUnit', { count: row.days_to_sell }), marginTaxLabel(row.margin_taxed, t),
  ]
}

function marginCard(row: VehicleStockMarginReportRow, formatMoney: MoneyFormatter, emDash: string): ReportCard {
  return {
    title: `${row.make} ${row.model} (${row.year})`,
    subtitle: `${row.sale_number} · ${row.buyer_name} · ${formatDate(row.invoice_date)}`,
    trailing: formatMoney(row.gross_margin_eur),
    trailingSub: marginPercentLabel(row, emDash),
  }
}

export default function VehicleStockReportsPage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])

  const navigate = useNavigate()
  const { state: urlState, update } = useVehicleStockReportsUrlState()
  const { tab, bucket, inventoryRole, stockStatus, page, from, to } = urlState

  const emDash = t('shared.emDash')

  const formatMoney = (value: string | null) => (value === null ? emDash : formatCurrency(value))

  const ageExportFilters = buildAgeExportFilters(bucket, inventoryRole, stockStatus)
  const ageReport = useVehicleStockAgeReport({ page, limit: 25, ...ageExportFilters })
  const marginReport = useVehicleStockMarginReport({ from, to, page, limit: 25 })
  const ageRows = ageReport.data?.data ?? []
  const marginRows = marginReport.data?.data ?? []
  const [activeReport, activeRows]: [ReportQuery & { data?: { meta: { pageCount: number } } }, unknown[]] = tab === 'age' ? [ageReport, ageRows] : [marginReport, marginRows]
  const isLoading = activeReport.isLoading

  const changeTab = (nextTab: ReportTab) => update({ tab: nextTab, page: 1 })

  const totalPages = activeReport.data?.meta.pageCount ?? 0
  const actionRecord = { tab, page, pageCount: totalPages }
  const actionContext: VehicleStockReportsActionContext = {
    navigate,
    exportCsv: () => { void exportReportCsv(tab, ageExportFilters, { from, to }, t) },
    changeTab,
    setBucket: (next) => update({ bucket: next, page: 1 }),
    changePage: (delta) => update({ page: Math.max(1, page + delta) }),
  }
  const { access, actions: reportActions } = useVehicleStockReportsActions(t, actionRecord, actionContext, !isLoading)
  usePublishVehicleStockReportsRecord(tab, page, totalPages)

  const ageHeaders = [
    t('reports.ageTable.vehicle'),
    t('reports.ageTable.vin'),
    t('reports.ageTable.plate'),
    t('reports.ageTable.role'),
    t('reports.ageTable.status'),
    t('reports.ageTable.age'),
    t('reports.ageTable.costBasis'),
    t('reports.ageTable.askingPrice'),
    t('reports.ageTable.calcProfit'),
    t('reports.ageTable.location'),
  ]

  const marginHeaders = [
    t('reports.marginTable.invoiceDate'),
    t('reports.marginTable.saleNumber'),
    t('reports.marginTable.buyer'),
    t('reports.marginTable.vehicle'),
    t('reports.marginTable.invoiceNumber'),
    t('reports.marginTable.role'),
    t('reports.marginTable.netSale'),
    t('reports.marginTable.costBasis'),
    t('reports.marginTable.grossMargin'),
    t('reports.marginTable.grossMarginPercent'),
    t('reports.marginTable.daysToSell'),
    t('reports.marginTable.taxation'),
  ]

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between max-sm:flex-wrap max-sm:gap-4 max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11">
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('reports.title')}</h1>
          <p className="text-muted-foreground">{t('reports.description')}</p>
        </div>
        <div className="flex gap-2 max-sm:flex-wrap">
          <RegistryActionButton action={reportActions.stock} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
          <RegistryActionButton action={reportActions.exportCsv} record={actionRecord} runContext={actionContext} access={access} variant="default" />
        </div>
      </div>

      <div className="flex gap-2" role="tablist" aria-label={t('reports.tabsAria')}>
        <RegistryActionButton action={reportActions.showAge} record={actionRecord} runContext={actionContext} access={access} showIcon={false} ariaRole="tab" aria-selected={tab === 'age'} variant={tab === 'age' ? 'default' : 'outline'} />
        <RegistryActionButton action={reportActions.showMargin} record={actionRecord} runContext={actionContext} access={access} showIcon={false} ariaRole="tab" aria-selected={tab === 'margin'} variant={tab === 'margin' ? 'default' : 'outline'} />
      </div>

      {tab === 'age' ? (
        <>
          <div className="flex flex-wrap gap-2" aria-label={t('reports.ageFilterAria')}>
            <RegistryActionButton action={reportActions.bucketAll} record={actionRecord} runContext={actionContext} access={access} showIcon={false} size="sm" variant={bucket === 'ALL' ? 'default' : 'outline'} />
            <AgeBucketButtons actions={reportActions.buckets} record={actionRecord} runContext={actionContext} access={access} bucket={bucket} summary={ageReport.data?.summary} failed={ageReport.isError} emDash={emDash} />
            <Select value={inventoryRole} onValueChange={(value) => update({ inventoryRole: value, page: 1 })}>
              <SelectTrigger className="w-44" aria-label={t('reports.inventoryRolePlaceholder')}><SelectValue placeholder={t('reports.inventoryRolePlaceholder')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t('reports.inventoryRoleAll')}</SelectItem>
                <SelectItem value="USED">{t('reports.roles.USED')}</SelectItem>
                <SelectItem value="NEW">{t('reports.roles.NEW')}</SelectItem>
                <SelectItem value="DEMO">{t('reports.roles.DEMO')}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={stockStatus} onValueChange={(value) => update({ stockStatus: value, page: 1 })}>
              <SelectTrigger className="w-44" aria-label={t('reports.stockStatusPlaceholder')}><SelectValue placeholder={t('reports.stockStatusPlaceholder')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">{t('reports.stockStatusAll')}</SelectItem>
                <SelectItem value="IN_STOCK">{t('reports.stockStatus.IN_STOCK')}</SelectItem>
                <SelectItem value="RESERVED">{t('reports.stockStatus.RESERVED')}</SelectItem>
                <SelectItem value="IN_PREP">{t('reports.stockStatus.IN_PREP')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <AgeTotalsCard totals={ageReport.isError ? undefined : ageReport.data?.summary.totals} t={t} formatMoney={formatMoney} emDash={emDash} />
          <ReportTable
            query={ageReport}
            loading={isLoading}
            headers={ageHeaders}
            rows={ageRows.map((row) => ageRowCells(row, t, formatMoney, emDash))}
            cards={ageRows.map((row) => ageCard(row, t, formatMoney, emDash))}
            onRowClick={(index) => navigate(`/vehicle-stock/${ageRows[index].id}`)}
          />
          <p className="text-sm text-muted-foreground">{calcProfitSummary(ageReport.data, t, formatMoney)}</p>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">{t('reports.from')}<input aria-label={t('reports.from')} type="date" className="h-10 rounded-md border px-3" value={from} onChange={(event) => { if (event.target.value) update({ from: event.target.value, page: 1 }) }} /></label>
            <label className="grid gap-1 text-sm">{t('reports.to')}<input aria-label={t('reports.to')} type="date" className="h-10 rounded-md border px-3" value={to} onChange={(event) => { if (event.target.value) update({ to: event.target.value, page: 1 }) }} /></label>
          </div>
          <MarginTotalsCard report={marginReport} formatMoney={formatMoney} emDash={emDash} />
          <ReportTable
            query={marginReport}
            loading={isLoading}
            headers={marginHeaders}
            rows={marginRows.map((row) => marginRowCells(row, t, formatMoney, emDash))}
            cards={marginRows.map((row) => marginCard(row, formatMoney, emDash))}
            onRowClick={(index) => navigate(`/vehicle-stock/sales/${marginRows[index].id}`)}
          />
        </>
      )}

      <div className="flex items-center justify-between text-sm">
        <span>{t('reports.pageSummary', { page, total: pageTotalLabel(activeReport.isError, totalPages, emDash) })}</span>
        <div className="flex gap-2">
          <RegistryActionButton action={reportActions.previousPage} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
          <RegistryActionButton action={reportActions.nextPage} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
        </div>
      </div>
      <ReportEmpty report={activeReport} rows={activeRows} />
    </div>
  )
}

type ReportQuery = { isError: boolean; isLoading: boolean; error: unknown; refetch: () => unknown }
type MoneyFormatter = (value: string | null) => string

function pageTotalLabel(failed: boolean, totalPages: number, emDash: string) {
  return failed ? emDash : totalPages
}

function ReportLink({ to, children }: { to: string; children: string }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      onClick={(event: MouseEvent) => event.stopPropagation()}
    >
      {children}
    </Link>
  )
}

function marginTotalItems(totals: VehicleStockMarginReportResponse['totals'] | undefined, t: ReportsTranslate, formatMoney: MoneyFormatter, emDash: string): Array<[string, string]> {
  // Without totals (error or still loading) every figure is a dash, never a fake zero.
  const of = (pick: (totals: VehicleStockMarginReportResponse['totals']) => string | null) => (totals ? pick(totals) : null) ?? emDash
  return [
    [t('reports.marginTotals.sales'), of((v) => String(v.count))],
    [t('reports.marginTotals.netRevenue'), of((v) => formatMoney(v.sale_price_total))],
    [t('reports.marginTotals.grossTotal', { known: of((v) => String(v.gross_margin_known_count)), total: of((v) => String(v.count)) }), of((v) => formatMoney(v.gross_margin_total))],
    [t('reports.marginTotals.grossAverage'), of((v) => formatMoney(v.gross_margin_average))],
    [t('reports.marginTotals.grossAveragePercent'), of((v) => (v.gross_margin_percent_average == null ? null : formatPercent(Number(v.gross_margin_percent_average), { maximumFractionDigits: 1 })))],
    [t('reports.marginTotals.daysToSell'), of((v) => (v.days_to_sell_average == null ? null : t('reports.daysUnit', { count: Math.round(Number(v.days_to_sell_average)) })))],
  ]
}

function MarginTotalsCard({ report, formatMoney, emDash }: { report: UseQueryResult<VehicleStockMarginReportResponse>; formatMoney: MoneyFormatter; emDash: string }) {
  const { t } = useTranslation('vehicleStock')
  const items = marginTotalItems(report.isError ? undefined : report.data?.totals, t, formatMoney, emDash)
  return (
    <Card><CardContent className="py-4 text-sm">
      <dl data-testid="margin-totals" className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
        {items.map(([label, value]) => (
          <div key={label} className="grid gap-0.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
    </CardContent></Card>
  )
}

function ReportEmpty({ report, rows }: { report: ReportQuery; rows: unknown[] }) {
  const { t } = useTranslation('vehicleStock')
  if (rows.length > 0 || report.isLoading || report.isError) return null
  return (
    <Empty className="p-6 md:p-6">
      <EmptyDescription>{t('reports.empty')}</EmptyDescription>
    </Empty>
  )
}

type ReportCell = string | ReactElement | { text: string; title: string }

function ReportTableCell({ cell }: { cell: ReportCell }) {
  const isText = typeof cell === 'object' && 'text' in cell
  return (
    <TableCell className="whitespace-nowrap" title={isText ? cell.title : undefined}>
      {isText ? cell.text : cell}
    </TableCell>
  )
}

type ReportCard = { title: string; subtitle: string; trailing: string; trailingSub: string; detail?: string; detailTitle?: string }

/** Phone (below md, like DataTable list mode): one tappable card per row, so vehicle and key figures are visible without sideways scrolling. */
function ReportCards({ cards, loading, onRowClick }: { cards: ReportCard[]; loading: boolean; onRowClick?: (index: number) => void }) {
  if (loading) return <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((key) => <div key={key} className="h-14 animate-pulse rounded-md border bg-muted/40" />)}</div>
  return (
    <ul className="divide-y rounded-md border" data-report-cards="true">
      {cards.map((card, index) => (
        <li key={`${card.title}-${card.subtitle}-${index}`}>
          <button type="button" className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left" onClick={() => onRowClick?.(index)}>
            <span className="min-w-0 flex-1">
              <span className="block break-words font-medium">{card.title}</span>
              <span className="block break-words text-sm text-muted-foreground">{card.subtitle}</span>
              {card.detail ? <span className="block break-words text-sm text-muted-foreground" title={card.detailTitle}>{card.detail}</span> : null}
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="block font-medium">{card.trailing}</span>
              <span className="block text-sm text-muted-foreground">{card.trailingSub}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function ReportTable({
  headers,
  rows,
  loading,
  cards,
  onRowClick,
  query,
}: {
  query: ReportQuery
  headers: string[]
  rows: ReportCell[][]
  loading: boolean
  cards: ReportCard[]
  onRowClick?: (index: number) => void
}) {
  const isPhone = useIsMobile()
  if (query.isError) return <ReportLoadError error={query.error} onRetry={() => void query.refetch()} />
  if (isPhone) return <ReportCards cards={cards} loading={loading} onRowClick={onRowClick} />
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>{headers.map((header) => <TableHead key={header}>{header}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {loading ? <TableSkeleton cols={headers.length} /> : rows.map((row, index) => (
            <TableRow key={index} className={onRowClick ? 'cursor-pointer' : undefined} onClick={() => onRowClick?.(index)}>
              {row.map((cell, cellIndex) => <ReportTableCell key={`${headers[cellIndex]}-${index}`} cell={cell} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
