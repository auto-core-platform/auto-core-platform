import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { formatCurrency } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { NovaPreviewPanel } from '@/components/vehicles/NovaPreviewPanel'
import type { SaleDeposit } from './sale-deposit'
import { tradeInSaleLink } from './trade-in-intake'
import { previewVatRate, saleTaxScheme, type SaleTaxScheme } from './sale-tax'

function PreviewValue({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div data-testid={testId}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  )
}

/** Net, VAT and gross of a standard-VAT sale, as the invoice will show them. */
function StandardAmounts({ sale }: { sale: VehicleSale | undefined }) {
  const { t } = useTranslation('vehicleStock')
  const money = useMoneyOrDash()
  const rate = previewVatRate(sale?.net_price_preview, sale?.vat_preview)
  return (
    <>
      <PreviewValue testId="sale-preview-net" label={t('sale.preview.net')} value={money(sale?.net_price_preview)} />
      <PreviewValue
        testId="sale-preview-vat"
        label={rate === null ? t('sale.preview.vat') : t('sale.preview.vatRate', { rate: formatNumber(rate) })}
        value={money(sale?.vat_preview)}
      />
      <PreviewValue testId="sale-preview-gross" label={t('sale.preview.gross')} value={money(sale?.sale_price)} />
    </>
  )
}

function useMoneyOrDash() {
  const { t } = useTranslation('vehicleStock')
  return (value: string | number | null | undefined) => (value != null ? formatCurrency(value) : t('shared.emDash'))
}

/** The internal figures; the API omits them without the cost right. */
function CostAmounts({
  sale,
  vehicle,
  scheme,
}: {
  sale: VehicleSale | undefined
  vehicle: VehicleStockDetail | undefined
  scheme: SaleTaxScheme
}) {
  const { t } = useTranslation('vehicleStock')
  const money = useMoneyOrDash()
  return (
    <>
      <PreviewValue
        testId="sale-preview-purchase-price"
        label={t('sale.preview.purchasePrice')}
        value={money(sale?.purchase_price_preview)}
      />
      <PreviewValue label={t('sale.preview.costBasis')} value={money(sale?.cost_basis_preview ?? (scheme === 'margin' ? vehicle?.cost_basis : undefined))} />
      {scheme === 'margin' ? (
        <PreviewValue
          testId="sale-preview-margin-vat"
          label={t('sale.preview.marginVat')}
          value={money(sale?.margin_vat_preview)}
        />
      ) : null}
      <PreviewValue
        testId="sale-preview-gross-profit"
        label={t('sale.preview.grossProfit')}
        value={money(sale?.gross_profit_preview)}
      />
    </>
  )
}

/** The amounts and the tax type the invoice will use. */
export function VehicleSaleTaxPreview({
  sale,
  vehicle,
}: {
  sale: VehicleSale | undefined
  vehicle: VehicleStockDetail | undefined
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const scheme = saleTaxScheme(sale, vehicle)
  // Cost and margin VAT are internal: hidden for members without the cost right (the API omits them too).
  const showCost = can(access, 'vehicle_stock.cost.read')
  return (
    <div className="rounded-lg border p-4 grid gap-3 md:grid-cols-4">
      {scheme === 'standard' ? <StandardAmounts sale={sale} /> : null}
      {showCost ? <CostAmounts sale={sale} vehicle={vehicle} scheme={scheme} /> : null}
      <PreviewValue label={t('sale.preview.taxMode')} value={t(`tax.${scheme}`)} />
    </div>
  )
}

/** One click to the trade-in's purchase: to book it in after the invoice, or to open it once booked (AUT-3586). */
function TradeInPurchaseLink({ sale }: { sale: VehicleSale }) {
  const { t } = useTranslation('vehicleStock')
  const link = tradeInSaleLink(useAccess(), sale)
  if (!link) return null
  return (
    <Button asChild variant={link.toBookIn ? 'default' : 'outline'} className="min-h-11 justify-self-start md:col-span-3">
      <Link to={link.path}>
        {link.toBookIn ? t('sale.tradeIn.bookIn', { vehicle: link.vehicle }) : t('sale.tradeIn.openPurchase')}
      </Link>
    </Button>
  )
}

/** The server sends null while the loan on the trade-in has no amount. */
function TradeInAmountDue({ amount }: { amount: VehicleSale['amount_due_preview'] }) {
  const { t } = useTranslation('vehicleStock')
  if (amount === null) return t('sale.tradeIn.restUnknown')
  return amount === undefined ? t('shared.emDash') : formatCurrency(amount)
}

/** The saved trade-in with its allowance and what the buyer still owes. */
export function VehicleSaleTradeInSummary({ sale }: { sale: VehicleSale | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (!sale?.trade_in_purchase) return null
  const tradeIn = sale.trade_in_purchase
  return (
    <div className="rounded-lg border p-4 grid gap-3 md:grid-cols-3">
      <div>
        <div className="text-xs text-muted-foreground">{t('sale.tradeIn.vehicle')}</div>
        <div className="font-medium">
          {`${tradeIn.year} ${tradeIn.make} ${tradeIn.model}`}
        </div>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('sale.tradeIn.allowance')}</div>
        <div className="font-medium">{formatCurrency(tradeIn.purchase_price)}</div>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">{t('sale.tradeIn.amountDue')}</div>
        <div className="font-medium">
          <TradeInAmountDue amount={sale.amount_due_preview} />
        </div>
      </div>
      <TradeInPurchaseLink sale={sale} />
    </div>
  )
}

/** The reservation deposit and what is left to collect; issuing the invoice credits the deposit on it. */
export function VehicleSaleDepositNotice({ deposit }: { deposit: SaleDeposit | null }) {
  const { t } = useTranslation('vehicleStock')
  if (!deposit) return null
  return (
    <div className="space-y-1 rounded-lg border p-4" data-testid="sale-deposit">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm font-medium">
        <span>{t('reservation.depositLine', { amount: formatCurrency(deposit.amount) })}</span>
        {deposit.rest === null ? null : <span>{t('sale.deposit.rest', { amount: formatCurrency(deposit.rest) })}</span>}
        {deposit.restUnknown ? <span>{t('sale.deposit.restUnknown')}</span> : null}
      </div>
      {deposit.rest === null ? null : <p className="text-sm text-muted-foreground">{t('sale.deposit.creditedOnInvoice')}</p>}
    </div>
  )
}

/** NoVA preview for the stock vehicle; the panel needs explicit nulls for unknown vehicle data. */
export function VehicleSaleNovaPreview({ vehicle }: { vehicle: VehicleStockDetail | undefined }) {
  const access = useAccess()
  // The calculation is refused (403) without `vehicle.nova.calculate`.
  if (!vehicle || !can(access, 'vehicle.nova.calculate')) return null
  return (
    <NovaPreviewPanel
      vehicleId={vehicle.id}
      firstRegistrationDate={vehicle.first_registration_date ?? null}
      co2Wltp={vehicle.co2_wltp_g_km ?? null}
      co2Nedc={vehicle.co2_nedc_g_km ?? null}
      typenscheinNo={vehicle.typenschein_no ?? null}
      novaClass={vehicle.nova_class ?? null}
    />
  )
}
