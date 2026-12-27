import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useReportMarginAccess } from './use-report-margin-access'
import { useVehicleLinkAccess } from './use-vehicle-link-access'
import { useEffect, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ReportLoadError } from '@/components/vehicle-stock/ReportLoadError'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fetchAllVehicleStockAgeRows, fetchAllVehicleStockMarginRows, type VehicleStockMarginReportFilters, type VehicleStockMarginReportResponse, type VehicleStockAgeReportResponse, type VehicleStockAgeReportRow, type VehicleStockMarginReportRow } from '@/api/vehicle-stock'
import { ReportEmptyState, ReportSearchField, ReportTable, type ReportCard, type ReportCell, type ReportHeader } from './VehicleStockReportTable'
import { useReportSortSearch } from './useReportSortSearch'
import { MissingCostHint } from './MissingCostHint'
import { MarginSellerTotals } from './MarginSellerTotals'
import { AgeCompanyTotals, MarginCompanyTotals } from './CompanyTotals'
import { companyColumn } from './vehicle-stock-report-company-column'
import { MarginTaxSchemeTotals } from './MarginTaxSchemeTotals'
import { creditRowLabel, marginRowPath } from './margin-credit-row'
import { exportVatCorrectionsCsv } from './vat-corrections-csv'
import { SellerSelect } from './SellerSelect'
import { useSellerEmployees } from './useVehicleSaleSeller'
import type { ReportSort, ReportSortDirection } from './vehicle-stock-report-sort'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { INFINITE_LIST_ROW_CAP } from '@/lib/infinite-list-query'
import { toast } from 'sonner'
import { yearToDateInputRange } from '@/lib/date-utils'
import { formatCurrency, formatDate, formatNumber, formatPercent } from '@/lib/format'
import type { TFunction } from 'i18next'
import { useVehicleStockReportsUrlState } from './use-vehicle-stock-reports-url-state'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ReportSiteScopeLabel, ReportSiteSelect } from '@/features/reports/report-site-scope'
import { useVehicleStockReportQueries, type AgeExportFilters } from './useVehicleStockReportQueries'
import { usePublishVehicleStockReportsRecord } from '@/features/actions/vehicle-stock-reports-palette-state'
import { useVehicleStockReportsActions } from '@/features/actions/use-vehicle-stock-reports-actions'
import {
  VEHICLE_STOCK_REPORT_AGE_BUCKETS,
  type VehicleStockReportTab,
  type VehicleStockReportsActionContext,
  type VehicleStockReportsActionRecord,
} from '@/features/actions/vehicle-stock-reports-actions'
import { DateField } from '@/components/ui/date-field'
import { useMarginRange, type MarginRangeError } from './use-margin-range'
import { resolveStockAsOf, type StockAsOf } from './stock-as-of'
import { StockAsOfField } from './StockAsOfField'

type ReportTab = VehicleStockReportTab

type ReportsTranslate = TFunction<'vehicleStock'>

function csvAmount(value: string | null): string {
  return value ? value.replace('.', ',') : ''
}

function inventoryRoleLabel(role: string | null, t: ReportsTranslate) {
  if (role === null) return t('reports.roles.UNKNOWN')
  if (role === 'USED' || role === 'NEW' || role === 'DEMO') {
    return t(`reports.roles.${role}`)
  }
  return role
}

function stockStatusLabel(status: string | null, t: ReportsTranslate) {
  if (!status) return ''
  return t(`reports.stockStatus.${status}` as 'reports.stockStatus.IN_STOCK', { defaultValue: status })
}

function marginTaxLabel(marginTaxed: boolean, t: ReportsTranslate) {
  return marginTaxed ? t('reports.taxMode.margin') : t('reports.taxMode.standard')
}

/** Cost of all exported rows in cents, so that no float drift reaches the file; empty when cost is hidden. A missing cost adds nothing. */
function costTotal(rows: VehicleStockAgeReportRow[]): string {
  if (rows.some((row) => row.cost_basis === undefined)) return ''
  const cents = rows.reduce((sum, row) => sum + Math.round(Number(row.cost_basis ?? 0) * 100), 0)
  return csvAmount((cents / 100).toFixed(2))
}

export function serializeStockAgeCsv(rows: VehicleStockAgeReportRow[], t: ReportsTranslate, asOfDay: string): string {
  const header = [
    t('reports.csvAge.make'),
    t('reports.csvAge.model'),
    t('reports.csvAge.year'),
    t('reports.csvAge.vin'),
    t('reports.csvAge.plate'),
    t('reports.csvAge.role'),
    t('reports.csvAge.status'),
    t('reports.csvAge.stockInDate'),
    t('reports.csvAge.daysInStock'),
    t('reports.csvAge.costBasisEur'),
    t('reports.csvAge.askingPriceEur'),
    t('reports.csvAge.calcProfitEur'),
    t('reports.csvAge.location'),
  ]
  const company = companyColumn(rows, t('reports.csvCompany'))
  const body = rows.map((row) => [
    row.make, row.model, String(row.year), row.vin ?? '', row.plate ?? '', inventoryRoleLabel(row.inventory_role, t),
    stockStatusLabel(row.stock_status, t), row.stock_in_date ? formatDate(row.stock_in_date) : '', row.days_in_stock === null ? '' : String(row.days_in_stock),
    csvAmount(row.cost_basis), csvAmount(row.asking_price), csvAmount(row.calculated_profit), row.location ?? '', ...company.cell(row),
  ])
  const columns = [...header, ...company.header]
  const total = columns.map(() => '')
  total[0] = t('reports.csvAgeTotal', { date: formatDate(asOfDay) })
  total[columns.indexOf(t('reports.csvAge.costBasisEur'))] = costTotal(rows)
  return serializeCsv([columns, ...body, total])
}

export function serializeMarginCsv(rows: VehicleStockMarginReportRow[], t: ReportsTranslate): string {
  const header = [
    t('reports.csvMargin.invoiceDate'),
    t('reports.csvMargin.saleNumber'),
    t('reports.csvMargin.make'),
    t('reports.csvMargin.model'),
    t('reports.csvMargin.year'),
    t('reports.csvMargin.seller'),
    t('reports.csvMargin.role'),
    t('reports.csvMargin.netSaleEur'),
    t('reports.csvMargin.costBasisEur'),
    t('reports.csvMargin.grossMarginEur'),
    t('reports.csvMargin.grossMarginPercent'),
    t('reports.csvMargin.daysToSell'),
    t('reports.csvMargin.marginTaxation'),
    t('reports.csvMargin.creditNote'),
  ]
  const company = companyColumn(rows, t('reports.csvCompany'))
  const body = rows.map((row) => [
    formatDate(row.invoice_date), row.sale_number, row.make, row.model,
    String(row.year), row.seller_name ?? '', inventoryRoleLabel(row.inventory_role, t), csvAmount(row.sale_price),
    csvAmount(row.cost_basis_snapshot), csvAmount(row.gross_margin_eur),
    csvAmount(row.gross_margin_percent), row.days_to_sell === null ? '' : String(row.days_to_sell),
    marginTaxLabel(row.margin_taxed, t), creditRowLabel(row, t) ?? '', ...company.cell(row),
  ])
  return serializeCsv([[...header, ...company.header], ...body])
}

type MarginExportFilters = Omit<VehicleStockMarginReportFilters, 'page' | 'limit'>

/** Exports every page of the active report with the same filters (AUT-1719), not just the rendered one. */
async function exportReportCsv(
  tab: ReportTab,
  ageFilters: AgeExportFilters,
  marginFilters: MarginExportFilters,
  asOfDay: string,
  t: ReportsTranslate,
) {
  try {
    const max = formatNumber(INFINITE_LIST_ROW_CAP)
    if (tab === 'age') {
      const { rows, capped } = await fetchAllVehicleStockAgeRows(ageFilters, INFINITE_LIST_ROW_CAP)
      downloadCsv(serializeStockAgeCsv(rows, t, asOfDay), t('reports.csvAgeFilename', { date: asOfDay }))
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

function allCount(counts: Record<string, number> | undefined): number {
  return Object.values(counts ?? {}).reduce((sum, value) => sum + value, 0)
}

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
    const quickFilter = value === 'over_90' && bucket !== value ? 'border-warning text-warning' : undefined
    return (
      <RegistryActionButton key={value} action={action} record={record} runContext={runContext} access={access} showIcon={false} size="sm" variant={bucket === value ? 'default' : 'outline'} className={quickFilter} label={`${action.label} (${count})`} />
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

function ageCard(row: VehicleStockAgeReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, siteParts: string[], showCost: boolean): ReportCard {
  return {
    title: `${row.make} ${row.model} (${row.year})`,
    subtitle: [row.plate ?? row.vin, row.location, ...siteParts].filter(Boolean).join(' · ') || emDash,
    trailing: row.days_in_stock === null ? t('reports.dateMissing') : t('reports.daysUnit', { count: row.days_in_stock }),
    trailingSub: showCost ? formatMoney(row.cost_basis) : '',
    detail: `${t('reports.ageTable.askingPrice')} ${formatMoney(row.asking_price)}${showCost ? ` · ${t('reports.ageTable.calcProfit')} ${formatMoney(row.calculated_profit)}` : ''}`,
    detailTitle: row.asking_price_source ? t(`reports.askingSource.${row.asking_price_source}`) : undefined,
  }
}

type AgeTotals = VehicleStockAgeReportResponse['summary']['totals']

function over90Detail(totals: AgeTotals | undefined, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, showCost: boolean): string {
  if (!totals) return emDash
  const share = totals.over_90_share_percent
  const shareText = share === null || share === undefined ? emDash : formatPercent(share, { maximumFractionDigits: 1 })
  if (!showCost) return t('reports.ageTotals.over90DetailNoCost', { count: totals.over_90_count, share: shareText })
  return t('reports.ageTotals.over90Detail', { count: totals.over_90_count, cost: formatMoney(totals.over_90_cost_basis), share: shareText })
}

function AgeTotalsCard({ totals, t, formatMoney, emDash, showCost, missingCost }: {
  showCost: boolean
  missingCost: ReactNode
  totals: AgeTotals | undefined
  t: ReportsTranslate
  formatMoney: (value: string | null) => string
  emDash: string
}) {
  const over90 = over90Detail(totals, t, formatMoney, emDash, showCost)
  const avg = totals?.average_days_in_stock
  return (
    <Card><CardContent role="group" aria-label={t('reports.ageTotals.aria')} className="flex flex-wrap gap-x-8 gap-y-2 py-4 text-sm">
      <span>{t('reports.ageTotals.vehicles')}: <strong>{totals ? totals.count : emDash}</strong></span>
      {showCost && <span>{t('reports.ageTotals.stockValue')}: <strong>{formatMoney(totals?.cost_basis ?? null)}</strong></span>}
      {showCost && missingCost}
      <span>{t('reports.ageTotals.avgDays')}: <strong>{avg === null || avg === undefined ? emDash : t('reports.daysUnit', { count: Math.round(avg) })}</strong></span>
      <span>{t('reports.ageTotals.over90')}: <strong>{over90}</strong></span>
    </CardContent></Card>
  )
}

function roleLabel(role: string | null, t: ReportsTranslate) {
  if (role === null) return t('reports.roles.UNKNOWN')
  return t(`reports.roles.${role}` as 'reports.roles.USED', { defaultValue: role })
}

/** The vehicle detail needs `vehicle_stock.read`; without it the name is text instead of a dead end (AUT-3609). */
function vehicleCell(vehicleId: string, label: string, linked: boolean): ReportCell {
  return linked ? <ReportLink key="vehicle" to={`/vehicle-stock/${vehicleId}`}>{label}</ReportLink> : label
}

function ageRowCells(row: VehicleStockAgeReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, siteParts: string[], showCost: boolean, linked: boolean): ReportCell[] {
  return [
    vehicleCell(row.id, `${row.make} ${row.model} (${row.year})`, linked),
    ...siteParts, row.vin ?? emDash, row.plate ?? emDash,
    roleLabel(row.inventory_role, t), stockStatusLabel(row.stock_status, t) || emDash,
    row.days_in_stock === null ? t('reports.dateMissing') : t('reports.daysUnit', { count: row.days_in_stock }),
    ...(showCost ? [formatMoney(row.cost_basis)] : []),
    askingPriceCell(row, t, formatMoney),
    ...(showCost ? [formatMoney(row.calculated_profit)] : []), row.location ?? emDash,
  ]
}

function marginPercentLabel(row: VehicleStockMarginReportRow, emDash: string) {
  return row.gross_margin_percent === null ? emDash : formatPercent(Number(row.gross_margin_percent), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

function marginDocumentCell(row: VehicleStockMarginReportRow, t: ReportsTranslate, emDash: string): ReportCell {
  const credit = creditRowLabel(row, t)
  if (credit) return <ReportLink key="invoice" to={marginRowPath(row)}>{credit}</ReportLink>
  if (!row.invoice_number) return emDash
  return <ReportLink key="invoice" to={`/sales/invoices/${row.invoice_id}`}>{row.invoice_number}</ReportLink>
}

function marginRowCells(row: VehicleStockMarginReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, siteParts: string[], linked: boolean): ReportCell[] {
  return [
    formatDate(row.invoice_date), ...siteParts,
    <ReportLink key="sale" to={`/vehicle-stock/sales/${row.id}`}>{row.sale_number}</ReportLink>,
    row.buyer_name,
    row.seller_name ?? emDash,
    vehicleCell(row.vehicle_id, `${row.make} ${row.model} (${row.year})`, linked),
    marginDocumentCell(row, t, emDash),
    roleLabel(row.inventory_role, t),
    formatMoney(row.sale_price), formatMoney(row.cost_basis_snapshot),
    formatMoney(row.gross_margin_eur), marginPercentLabel(row, emDash),
    row.days_to_sell === null ? emDash : t('reports.daysUnit', { count: row.days_to_sell }), marginTaxLabel(row.margin_taxed, t),
  ]
}

function marginCard(row: VehicleStockMarginReportRow, t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, siteParts: string[]): ReportCard {
  const vehicle = `${row.make} ${row.model} (${row.year})`
  const credit = creditRowLabel(row, t)
  return {
    title: credit ?? vehicle,
    subtitle: [credit && vehicle, row.sale_number, row.buyer_name, row.seller_name, formatDate(row.invoice_date), roleLabel(row.inventory_role, t), ...siteParts].filter(Boolean).join(' · '),
    trailing: formatMoney(row.gross_margin_eur),
    trailingSub: marginPercentLabel(row, emDash),
  }
}

function buildAgeHeaders(t: ReportsTranslate, siteHeader: ReportHeader[], showCost: boolean): ReportHeader[] {
  return [
  { label: t('reports.ageTable.vehicle') },
  ...siteHeader,
  { label: t('reports.ageTable.vin') },
  { label: t('reports.ageTable.plate') },
  { label: t('reports.ageTable.role') },
  { label: t('reports.ageTable.status') },
  { label: t('reports.ageTable.age'), sortField: 'days_in_stock' },
  ...(showCost ? [{ label: t('reports.ageTable.costBasis'), sortField: 'cost_basis' }] : []),
  { label: t('reports.ageTable.askingPrice'), sortField: 'asking_price' },
  ...(showCost ? [{ label: t('reports.ageTable.calcProfit') }] : []),
  { label: t('reports.ageTable.location') },
  ]
}

function buildMarginHeaders(t: ReportsTranslate, siteHeader: ReportHeader[]): ReportHeader[] {
  return [
  { label: t('reports.marginTable.invoiceDate'), sortField: 'invoice_date' },
  ...siteHeader,
  { label: t('reports.marginTable.saleNumber') },
  { label: t('reports.marginTable.buyer') },
  { label: t('reports.marginTable.seller') },
  { label: t('reports.marginTable.vehicle') },
  { label: t('reports.marginTable.invoiceNumber') },
  { label: t('reports.marginTable.role') },
  { label: t('reports.marginTable.netSale') },
  { label: t('reports.marginTable.costBasis') },
  { label: t('reports.marginTable.grossMargin'), sortField: 'gross_margin_eur' },
  { label: t('reports.marginTable.grossMarginPercent'), sortField: 'gross_margin_percent', align: 'right' },
  { label: t('reports.marginTable.daysToSell') },
  { label: t('reports.marginTable.taxation') },
  ]
}

function AgeSelects({ t, inventoryRole, stockStatus, update }: { t: ReportsTranslate; inventoryRole: string; stockStatus: string; update: (patch: { inventoryRole?: string; stockStatus?: string; page: number }) => void }) {
  return (
    <>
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
    </>
  )
}

export default function VehicleStockReportsPage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])

  const navigate = useNavigate()
  const { state: urlState, update } = useVehicleStockReportsUrlState()
  const { bucket, inventoryRole, stockStatus, missingCost, page, from, to, seller } = urlState
  const { canViewMargin, tab } = useReportMarginAccess(urlState.tab)
  const linkVehicles = useVehicleLinkAccess()

  const { sort, searchTerm, searching, sortQuery, searchQuery, onSort, setSort, changeSearch } = useReportSortSearch(tab, urlState, update)

  const marginRange = useMarginRange(from, to, update)
  const stockAsOf = resolveStockAsOf(urlState.asOf)
  const rangeInvalid = tab === 'margin' ? marginRange.invalid : Boolean(stockAsOf.error)

  const emDash = t('shared.emDash')

  // Cost fields are absent (undefined) for members without the right to see them.
  const formatMoney = (value: string | null | undefined) => (value == null ? emDash : formatCurrency(value))

  const { scope, ageExportFilters, marginExportFilters, ageReport, marginReport } = useVehicleStockReportQueries({ bucket, inventoryRole, stockStatus, missingCost, stockAsOf, from, to, seller, page, sortQuery, searchQuery, canViewMargin })
  const activeRows = (tab === 'age' ? ageReport : marginReport).data?.data ?? []
  const activeReport = tab === 'age' ? ageReport : marginReport
  const isLoading = activeReport.isLoading
  const hasNoRows = activeRows.length === 0 && !isLoading && !activeReport.isError

  const changeTab = (nextTab: ReportTab) => update({ tab: nextTab, page: 1, sort: '' })

  const totalPages = activeReport.data?.meta.pageCount ?? 0
  const actionRecord = { tab, page, pageCount: totalPages, rangeInvalid }
  const actionContext: VehicleStockReportsActionContext = {
    navigate,
    exportCsv: () => { void exportReportCsv(tab, ageExportFilters, marginExportFilters, stockAsOf.day, t) },
    exportVatCorrections: () => { void exportVatCorrectionsCsv(t) },
    changeTab,
    setBucket: (next) => update({ bucket: next, page: 1 }),
    changePage: (delta) => update({ page: Math.max(1, page + delta) }),
    resetFilters: () => update(tab === 'age'
      ? { bucket: 'ALL', inventoryRole: 'ALL', stockStatus: 'ALL', missingCost: 'ALL', asOf: '', q: '', page: 1 }
      : { ...yearToDateInputRange(), seller: 'ALL', page: 1 }),
  }
  const { access, actions: reportActions } = useVehicleStockReportsActions(t, actionRecord, actionContext, !isLoading)
  usePublishVehicleStockReportsRecord(tab, page, totalPages, rangeInvalid)

  const siteHeader: ReportHeader[] = scope.columnHeader(t('reports.site')).map((label) => ({ label }))
  const siteCell = (siteId: string | null) => scope.columnCell(siteId, emDash)
  const headers = tab === 'age' ? buildAgeHeaders(t, siteHeader, canViewMargin) : buildMarginHeaders(t, siteHeader)

  const emptyState = <ReportEmptyState tab={tab} searching={searching} action={<RegistryActionButton action={reportActions.resetFilters} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />} />

  const section: SectionBase = { emptyState, headers, t, formatMoney, emDash, siteCell, loading: isLoading, sort, onSort, onSetSort: setSort, navigate, actionRecord, actionContext, access, showCost: canViewMargin, linkVehicles }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between max-sm:flex-wrap max-sm:gap-4 max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11">
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('reports.title')}</h1>
          <ReportSiteScopeLabel isAll={scope.isAll} name={scope.selectedName} allLabel={t('reports.scopeAll')} siteLabel={t('reports.scopeSite', { name: scope.selectedName })} company={scope.selectedCompany} companyLabel={(name) => t('reports.scopeCompany', { name })} />
          <StockAsOfHeading tab={tab} asOf={stockAsOf} />
        </div>
        <div className="flex gap-2 max-sm:flex-wrap">
          <RegistryActionButton action={reportActions.stock} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
          <RegistryActionButton action={reportActions.vatCorrections} record={actionRecord} runContext={actionContext} access={access} variant="outline" />
          <RegistryActionButton action={reportActions.exportCsv} record={actionRecord} runContext={actionContext} access={access} variant="default" />
        </div>
      </div>

      <ReportSiteSelect sites={scope.sites} value={scope.value} onChange={(value) => { scope.select(value); update({ page: 1 }) }} label={t('reports.site')} allLabel={t('reports.siteAll')} companies={scope.companies} companyOptionLabel={(name) => t('reports.siteCompany', { name })} />

      <div className="flex gap-2" role="tablist" aria-label={t('reports.tabsAria')}>
        <RegistryActionButton action={reportActions.showAge} record={actionRecord} runContext={actionContext} access={access} showIcon={false} ariaRole="tab" aria-selected={tab === 'age'} variant={tab === 'age' ? 'default' : 'outline'} />
        <RegistryActionButton action={reportActions.showMargin} record={actionRecord} runContext={actionContext} access={access} showIcon={false} ariaRole="tab" aria-selected={tab === 'margin'} variant={tab === 'margin' ? 'default' : 'outline'} />
      </div>

      {tab === 'age'
        ? <AgeSection base={section} ageReport={ageReport} filters={{ urlState, update, searchTerm, changeSearch, reportActions, asOf: stockAsOf }} />
        : <MarginSection {...section} marginReport={marginReport} range={marginRange} seller={seller} update={update} />}

      <ReportFooter
        hidden={rangeInvalid || hasNoRows}
        page={page}
        pageCount={activeReport.isError ? emDash : totalPages}
        t={t}
        reportActions={reportActions}
        actionRecord={actionRecord}
        actionContext={actionContext}
        access={access}
      />
    </div>
  )
}

type ReportActionsProps = Pick<ReturnType<typeof useVehicleStockReportsActions>, 'access'> & {
  reportActions: ReturnType<typeof useVehicleStockReportsActions>['actions']
  actionRecord: { tab: ReportTab; page: number; pageCount: number; rangeInvalid: boolean }
  actionContext: VehicleStockReportsActionContext
}

/** Page switcher below the report; hidden while the margin date range is invalid or there are no rows. */
function ReportFooter({ hidden, page, pageCount, t, reportActions, actionRecord, actionContext, access }: ReportActionsProps & {
  hidden: boolean
  page: number
  pageCount: number | string
  t: ReportsTranslate
}) {
  if (hidden) return null
  return (
    <div className="flex items-center justify-between text-sm">
      <span>{t('reports.pageSummary', { page, total: pageCount })}</span>
      <div className="flex gap-2">
        <RegistryActionButton action={reportActions.previousPage} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
        <RegistryActionButton action={reportActions.nextPage} record={actionRecord} runContext={actionContext} access={access} showIcon={false} variant="outline" />
      </div>
    </div>
  )
}

type SectionBase = {
  emptyState: ReactNode
  t: ReportsTranslate
  headers: ReportHeader[]
  formatMoney: (value: string | null) => string
  emDash: string
  siteCell: (siteId: string | null) => string[]
  loading: boolean
  sort: ReportSort | undefined
  onSort: (field: string) => void
  onSetSort: (field: string, direction?: ReportSortDirection) => void
  navigate: (to: string) => void
  actionRecord: VehicleStockReportsActionRecord
  actionContext: VehicleStockReportsActionContext
  access: Access
  /** Cost and calculated profit columns and totals; only with `vehicle_stock.report.margin`. */
  showCost: boolean
  linkVehicles: boolean
}

type ReportUpdate = ReturnType<typeof useVehicleStockReportsUrlState>['update']

function ageTable(rows: VehicleStockAgeReportRow[], t: ReportsTranslate, formatMoney: (value: string | null) => string, emDash: string, siteCell: (siteId: string | null) => string[], showCost: boolean, linked: boolean) {
  return {
    rows: rows.map((row) => ageRowCells(row, t, formatMoney, emDash, siteCell(row.site_id), showCost, linked)),
    cards: rows.map((row) => ageCard(row, t, formatMoney, emDash, siteCell(row.site_id), showCost)),
  }
}

type AgeFilterState = {
  urlState: ReturnType<typeof useVehicleStockReportsUrlState>['state']
  update: ReportUpdate
  searchTerm: string
  changeSearch: (next: string) => void
  reportActions: ReportActions
  asOf: StockAsOf
}

function StockAsOfHeading({ tab, asOf }: { tab: ReportTab; asOf: StockAsOf }) {
  const { t } = useTranslation('vehicleStock')
  if (tab !== 'age' || asOf.error) return null
  return <p className="text-sm font-medium">{t('reports.asOfHeading', { date: formatDate(asOf.day) })}</p>
}

function AgeFilterBar({ base, ageReport, filters }: {
  base: SectionBase
  ageReport: ReturnType<typeof useVehicleStockReportQueries>['ageReport']
  filters: AgeFilterState
}) {
  const { t, actionRecord, actionContext, access, emDash } = base
  const { urlState, update, searchTerm, changeSearch, reportActions } = filters
  const { bucket, inventoryRole, stockStatus } = urlState
  return (
      <div className="flex flex-wrap gap-2" aria-label={t('reports.ageFilterAria')}>
        <RegistryActionButton action={reportActions.bucketAll} record={actionRecord} runContext={actionContext} access={access} showIcon={false} size="sm" variant={bucket === 'ALL' ? 'default' : 'outline'} label={`${reportActions.bucketAll.label} (${ageReport.isError ? emDash : allCount(ageReport.data?.summary.bucket_counts)})`} />
        <ReportSearchField value={searchTerm} onChange={changeSearch} />
        <AgeBucketButtons actions={reportActions.buckets} record={actionRecord} runContext={actionContext} access={access} bucket={bucket} summary={ageReport.data?.summary} failed={ageReport.isError} emDash={emDash} />
        <AgeSelects t={t} inventoryRole={inventoryRole} stockStatus={stockStatus} update={update} />
      </div>
  )
}

function AgeSection({ base, ageReport, filters }: {
  base: SectionBase
  ageReport: ReturnType<typeof useVehicleStockReportQueries>['ageReport']
  filters: AgeFilterState
}) {
  const { t, emptyState, headers, formatMoney, emDash, siteCell, loading, sort, onSort, onSetSort, navigate, showCost, linkVehicles } = base
  const { asOf, update } = filters
  const ageRows = ageReport.data?.data ?? []
  const table = ageTable(ageRows, t, formatMoney, emDash, siteCell, showCost, linkVehicles)
  const asOfField = <StockAsOfField asOf={asOf} onChange={(day) => update({ asOf: day, page: 1 })} />
  // An invalid Stichtag has no report: nothing of another day is shown under it.
  if (asOf.error) return asOfField
  return (
    <>
      {asOfField}
      <AgeFilterBar base={base} ageReport={ageReport} filters={filters} />
      <AgeTotalsCard totals={ageReport.isError ? undefined : ageReport.data?.summary.totals} t={t} formatMoney={formatMoney} emDash={emDash} showCost={showCost} missingCost={<MissingCostHint totals={ageReport.isError ? undefined : ageReport.data?.summary.totals} active={filters.urlState.missingCost === 'true'} onToggle={(missingCost) => filters.update({ missingCost, page: 1 })} />} />
      <AgeCompanyTotals totals={ageReport.isError ? undefined : ageReport.data?.summary.by_company} showCost={showCost} />
      <GuardedReportTable
        query={ageReport}
        emptyState={emptyState}
        loading={loading}
        headers={headers}
        sort={sort}
        onSort={onSort}
        onSetSort={onSetSort}
        rows={table.rows}
        cards={table.cards}
        onRowClick={linkVehicles ? (index) => navigate(`/vehicle-stock/${ageRows[index].id}`) : undefined}
      />
      {showCost && !asOf.past && <CalcProfitLine report={ageReport} t={t} formatMoney={formatMoney} />}
    </>
  )
}

function CalcProfitLine({ report, t, formatMoney }: { report: { isError: boolean; data?: Parameters<typeof calcProfitSummary>[0] }; t: ReportsTranslate; formatMoney: (value: string | null) => string }) {
  if (report.isError) return null
  return <p className="text-sm text-muted-foreground">{calcProfitSummary(report.data, t, formatMoney)}</p>
}

function MarginSellerFilter({ seller, update }: { seller: string; update: ReportUpdate }) {
  const { t } = useTranslation('vehicleStock')
  const employees = useSellerEmployees()
  const access = useAccess()
  // Without `employee.read` there is nobody to pick from (AUT-3609); the totals still name the sellers.
  if (!can(access, 'employee.read')) return null
  return (
    <label className="grid gap-1 text-sm">{t('seller.label')}
      <SellerSelect
        employees={employees}
        value={seller === 'ALL' ? null : seller}
        onChange={(next) => update({ seller: next ?? 'ALL', page: 1 })}
        emptyLabel={t('seller.all')}
        label={t('seller.label')}
      />
    </label>
  )
}

function MarginRangeField({ field, range, t }: { field: 'from' | 'to'; range: ReturnType<typeof useMarginRange>; t: ReportsTranslate }) {
  const error: MarginRangeError | undefined = range.errors[field]
  const errorId = `margin-range-${field}-error`
  return (
    <div className="grid gap-1">
      <label className="grid gap-1 text-sm">{t(`reports.${field}`)}
        <DateField aria-label={t(`reports.${field}`)} value={range.draft[field]} onChange={(next) => range.change(field, next)} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} />
      </label>
      {error ? <span id={errorId} role="alert" className="text-sm text-destructive">{error === 'rangeEmpty' ? t('reports.rangeEmpty') : t('reports.rangeFromAfterTo')}</span> : null}
    </div>
  )
}

function MarginSection({ t, range, seller, update, marginReport, ...results }: SectionBase & {
  marginReport: ReturnType<typeof useVehicleStockReportQueries>['marginReport']
  range: ReturnType<typeof useMarginRange>
  seller: string
  update: ReportUpdate
}) {
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <MarginRangeField field="from" range={range} t={t} />
        <MarginRangeField field="to" range={range} t={t} />
        <MarginSellerFilter seller={seller} update={update} />
      </div>
      {range.invalid ? null : <MarginResults t={t} marginReport={marginReport} {...results} />}
    </>
  )
}

function MarginResults({ t, emptyState, headers, formatMoney, emDash, siteCell, loading, sort, onSort, onSetSort, navigate, marginReport, linkVehicles }: SectionBase & {
  marginReport: ReturnType<typeof useVehicleStockReportQueries>['marginReport']
}) {
  const marginRows = marginReport.data?.data ?? []
  const totals = marginReport.isError ? undefined : marginReport.data?.totals
  return (
    <>
      <MarginTotalsCard totals={totals} formatMoney={formatMoney} />
      <MarginCompanyTotals totals={totals?.by_company} />
      <MarginSellerTotals sellers={totals?.by_seller} formatMoney={formatMoney} />
      <MarginTaxSchemeTotals schemes={totals?.by_tax_scheme} formatMoney={formatMoney} />
      <GuardedReportTable
        query={marginReport}
        emptyState={emptyState}
        loading={loading}
        headers={headers}
        sort={sort}
        onSort={onSort}
        onSetSort={onSetSort}
        rows={marginRows.map((row) => marginRowCells(row, t, formatMoney, emDash, siteCell(row.site_id), linkVehicles))}
        cards={marginRows.map((row) => marginCard(row, t, formatMoney, emDash, siteCell(row.site_id)))}
        onRowClick={(index) => navigate(marginRowPath(marginRows[index]))}
      />
    </>
  )
}

type ReportQuery = { isError: boolean; error: unknown; refetch: () => unknown }

/** A failed load shows the error with retry instead of an empty table. */
function GuardedReportTable({ query, emptyState, ...props }: ComponentProps<typeof ReportTable> & { query: ReportQuery; emptyState: ReactNode }) {
  if (query.isError) return <ReportLoadError error={query.error} onRetry={() => void query.refetch()} />
  if (!props.loading && props.rows.length === 0) return <>{emptyState}</>
  return <ReportTable {...props} />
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

function MarginTotalsCard({ totals, formatMoney }: {
  totals: VehicleStockMarginReportResponse['totals'] | undefined
  formatMoney: (value: string | null) => string
}) {
  const { t } = useTranslation('vehicleStock')
  const emDash = t('shared.emDash')
  // Without totals (error or still loading) every figure is a dash, never a fake zero.
  const of = (pick: (value: VehicleStockMarginReportResponse['totals']) => string | null) => (totals ? pick(totals) : null) ?? emDash
  const items: Array<[string, string]> = [
    [t('reports.marginTotals.sales'), of((v) => String(v.count))],
    [t('reports.marginTotals.netRevenue'), of((v) => formatMoney(v.sale_price_total))],
    [t('reports.marginTotals.grossTotal', { known: of((v) => String(v.gross_margin_known_count)), total: of((v) => String(v.count)) }), of((v) => formatMoney(v.gross_margin_total))],
    [t('reports.marginTotals.grossAverage'), of((v) => formatMoney(v.gross_margin_average))],
    [t('reports.marginTotals.grossAveragePercent'), of((v) => (v.gross_margin_percent_average == null ? null : formatPercent(Number(v.gross_margin_percent_average), { maximumFractionDigits: 1 })))],
    [t('reports.marginTotals.daysToSell'), of((v) => (v.days_to_sell_average == null ? null : t('reports.daysUnit', { count: Math.round(Number(v.days_to_sell_average)) })))],
  ]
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
