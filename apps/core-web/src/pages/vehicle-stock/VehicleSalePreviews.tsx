import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useTranslation } from 'react-i18next'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { formatCurrency } from '@/lib/utils'
import { NovaPreviewPanel } from '@/components/vehicles/NovaPreviewPanel'
import type { SaleDeposit } from './sale-deposit'

/** Cost basis, margin VAT and tax mode the invoice will use. */
export function VehicleSaleTaxPreview({
  sale,
  vehicle,
}: {
  sale: VehicleSale | undefined
  vehicle: VehicleStockDetail | undefined
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const emDash = t('shared.emDash')
  const vatPreview = sale?.margin_vat_preview
  const purchasePreview = sale?.purchase_price_preview
  const costPreview = sale?.cost_basis_preview ?? vehicle?.cost_basis
  // Cost and margin VAT are internal: hidden for members without the cost right (the API omits them too).
  const showCost = can(access, 'vehicle_stock.cost.read')
  return (
    <div className="rounded-lg border p-4 grid gap-3 md:grid-cols-4">
      {showCost && (
        <>
          <div data-testid="sale-preview-purchase-price">
            <div className="text-xs text-muted-foreground">{t('sale.preview.purchasePrice')}</div>
            <div className="font-medium">{purchasePreview != null ? formatCurrency(purchasePreview) : emDash}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{t('sale.preview.costBasis')}</div>
            <div className="font-medium">{costPreview != null ? formatCurrency(costPreview) : emDash}</div>
          </div>
          <div data-testid="sale-preview-margin-vat">
            <div className="text-xs text-muted-foreground">{t('sale.preview.marginVat')}</div>
            <div className="font-medium">{vatPreview != null ? formatCurrency(vatPreview) : emDash}</div>
          </div>
        </>
      )}
      <div>
        <div className="text-xs text-muted-foreground">{t('sale.preview.taxMode')}</div>
        <div className="font-medium">{t('sale.preview.taxModeMarginScheme')}</div>
      </div>
    </div>
  )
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
          {sale.amount_due_preview != null ? formatCurrency(sale.amount_due_preview) : t('shared.emDash')}
        </div>
      </div>
    </div>
  )
}

/** The reservation deposit and what is left to collect; the invoice itself still shows the full amount. */
export function VehicleSaleDepositNotice({ deposit }: { deposit: SaleDeposit | null }) {
  const { t } = useTranslation('vehicleStock')
  if (!deposit) return null
  return (
    <div className="space-y-1 rounded-lg border p-4" data-testid="sale-deposit">
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm font-medium">
        <span>{t('reservation.depositLine', { amount: formatCurrency(deposit.amount) })}</span>
        {deposit.rest === null ? null : <span>{t('sale.deposit.rest', { amount: formatCurrency(deposit.rest) })}</span>}
      </div>
      {deposit.rest === null ? null : <p className="text-sm text-destructive">{t('sale.deposit.notOnInvoice')}</p>}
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
