import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCostTypeLabels } from '@/features/purchase-bills/cost-type'
import { formatCurrency, formatNumber } from '@/lib/format'
import { purchaseBillLineAmounts, purchaseBillTotals } from './purchase-bill-totals'
import { formatUnitPrice } from '@/lib/unit-price'

/** Tax code and stored DATEV reference rate under the 0 % of a non-domestic line. */
function LineTaxCodeNote({ line }: { line: PurchaseInvoice['lines'][number] }) {
    const { t } = useTranslation('finance')
    if (!line.tax_code || line.tax_code === 'DOMESTIC') return null
    const label = {
        INTRA_COMMUNITY: t('purchaseBills.taxCode.INTRA_COMMUNITY'),
        REVERSE_CHARGE: t('purchaseBills.taxCode.REVERSE_CHARGE'),
        THIRD_COUNTRY: t('purchaseBills.taxCode.THIRD_COUNTRY'),
    }[line.tax_code]
    return (
        <span className="block text-xs text-muted-foreground">
            {label}
            {line.export_tax_rate != null ? ` · ${t('columns.exportTaxRate')} ${formatNumber(line.export_tax_rate)} %` : ''}
        </span>
    )
}

/** The car a line bills, and the hint that the tax of its sale needs a look (AUT-4881). */
function LineVehicle({ line }: { line: PurchaseInvoice['lines'][number] }) {
    const { t } = useTranslation('finance')
    const car = line.vehicle_purchase
    if (!car) return null
    return (
        <>
            <span className="block text-xs font-normal text-muted-foreground">
                {t('purchaseBills.vehicle.label')}: {car.make} {car.model} · {car.purchase_number}
            </span>
            {line.tax_check_required && (
                <span className="block text-xs font-medium text-warning">{t('vehiclePayables.bill.taxCheck')}</span>
            )}
        </>
    )
}

/** Line items of a posted purchase bill; renders nothing when the bill has none. */
export function PurchaseBillLinesTable({ lines, totalAmount }: { lines: PurchaseInvoice['lines']; totalAmount: string }) {
    const { t } = useTranslation('finance')
    const costTypeLabels = useCostTypeLabels()

    if (!lines || lines.length === 0) return null
    const totals = purchaseBillTotals({ lines, total_amount: totalAmount })

    return (
        <div className="@container mt-8 border-t pt-6">
            <h2 className="text-lg font-semibold mb-4">{t('purchaseBills.detail.lineItems')}</h2>
            <Table className="@max-3xl:block @max-3xl:[&_tbody]:block">
                <TableHeader className="@max-3xl:hidden">
                    <TableRow>
                        <TableHead>{t('columns.description')}</TableHead>
                        <TableHead>{t('columns.orderNumber')}</TableHead>
                        <TableHead className="text-right">{t('columns.quantity')}</TableHead>
                        <TableHead className="text-right">{t('columns.unitPrice')}</TableHead>
                        <TableHead className="text-right">{t('columns.taxPercent')}</TableHead>
                        <TableHead className="text-right">{t('columns.netColumn')}</TableHead>
                        <TableHead className="text-right">{t('columns.grossColumn')}</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {lines.map((line) => {
                        const amounts = purchaseBillLineAmounts(line)
                        return (
                        <TableRow key={line.id} className="@max-3xl:grid @max-3xl:grid-cols-6 @max-3xl:gap-2 @max-3xl:p-3">
                            <TableCell className="@max-3xl:col-span-6 @max-3xl:p-0 @max-3xl:font-medium">
                                {line.is_rounding ? t('purchaseBills.detail.totals.rounding') : line.description}
                                {line.cost_type ? (
                                    <span className="block text-xs font-normal text-muted-foreground">{costTypeLabels[line.cost_type]}</span>
                                ) : null}
                                <LineVehicle line={line} />
                                {Number(line.missing_quantity ?? 0) > 0 && (
                                    <span className="block text-xs font-medium text-warning" data-testid="line-missing-goods">
                                        {t('purchaseBills.differences.notDelivered', { quantity: formatNumber(line.missing_quantity ?? '0') })}
                                    </span>
                                )}
                            </TableCell>
                            <TableCell data-label={t('columns.orderNumber')} className="@max-3xl:col-span-6 @max-3xl:empty:hidden @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">
                                {line.purchase_order_item ? (
                                    <Link
                                        to={`/purchase-orders/${line.purchase_order_item.purchase_order_id}`}
                                        className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-primary hover:underline"
                                    >
                                        {line.purchase_order_item.purchase_order.order_number}
                                    </Link>
                                ) : null}
                            </TableCell>
                            <TableCell data-label={t('columns.quantity')} className="text-right @max-3xl:col-span-2 @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">{line.quantity}</TableCell>
                            <TableCell data-label={t('columns.unitPrice')} className="text-right @max-3xl:col-span-2 @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">{formatUnitPrice(line.unit_price)}</TableCell>
                            <TableCell data-label={t('columns.taxPercent')} className="text-right @max-3xl:col-span-2 @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">{formatNumber(line.tax_rate)}<LineTaxCodeNote line={line} /></TableCell>
                            <TableCell data-label={t('columns.netColumn')} className="text-right @max-3xl:col-span-3 @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">{formatCurrency(amounts.net)}</TableCell>
                            <TableCell data-label={t('columns.grossColumn')} className="text-right @max-3xl:col-span-3 @max-3xl:p-0 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">{formatCurrency(amounts.gross)}</TableCell>
                        </TableRow>
                        )
                    })}
                </TableBody>
            </Table>
            <dl aria-label={t('purchaseBills.detail.totals.title')} className="mt-4 ml-auto w-full max-w-sm space-y-1.5 text-sm">
                {totals.buckets.map((bucket) => (
                    <div key={bucket.rate} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">
                            {t('purchaseBills.detail.totals.taxRateRow', { rate: formatNumber(bucket.rate), net: formatCurrency(bucket.net) })}
                        </dt>
                        <dd className="tabular-nums shrink-0">{formatCurrency(bucket.tax)}</dd>
                    </div>
                ))}
                <div className="flex justify-between gap-4 border-t pt-1.5">
                    <dt className="text-muted-foreground">{t('purchaseBills.detail.totals.net')}</dt>
                    <dd className="tabular-nums">{formatCurrency(totals.net)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">{t('purchaseBills.detail.totals.tax')}</dt>
                    <dd className="tabular-nums">{formatCurrency(totals.tax)}</dd>
                </div>
                {totals.rounding !== 0 && (
                    <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">{t('purchaseBills.detail.totals.rounding')}</dt>
                        <dd className="tabular-nums">{formatCurrency(totals.rounding)}</dd>
                    </div>
                )}
                <div className="flex justify-between gap-4 border-t pt-1.5 font-semibold">
                    <dt>{t('purchaseBills.detail.totals.gross')}</dt>
                    <dd className="tabular-nums">{formatCurrency(totals.gross)}</dd>
                </div>
            </dl>
        </div>
    )
}
