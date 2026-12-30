import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useDownPayments } from '@/api/down-payments'
import { useSetVehicleSaleMarginWaiver, type VehicleSale } from '@/api/vehicle-stock'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { TaxCaseCard } from '@/components/tax-case/TaxCaseCard'
import { mayNeedTaxCase } from '@/components/tax-case/tax-case-state'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleSaleMarginWaiverAction } from '@/features/actions/vehicle-tax-actions'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-4790: an open down payment (domestic VAT) keeps the sale from turning tax-free. */
function VehicleSaleTaxCase({ sale, locked }: { sale: VehicleSale; locked: boolean }) {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const relevant = mayNeedTaxCase(sale.customer, sale.tax_case)
  const { data } = useDownPayments({ vehicleSaleId: sale.id }, relevant && can(access, 'invoice.read'))
  const open = data?.some((payment) => payment.status !== 'CANCELLED')
  return (
    <TaxCaseCard
      target={{ kind: 'vehicleSale', id: sale.id }}
      version={`${sale.customer_id}|${sale.margin_waived}`}
      disabled={locked}
      relevant={relevant}
      taxFreeBlockedReason={open ? t('taxCase.openDownPayment') : undefined}
    />
  )
}

/** Waiver of the margin scheme for one draft sale of a margin car. */
function MarginWaiverButton({ sale }: { sale: VehicleSale }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useSetVehicleSaleMarginWaiver()
  const action = useMemo(() => createVehicleSaleMarginWaiverAction(t), [t])
  const apply = useCallback(
    async (waived: boolean) => {
      try {
        await mutateAsync({ id: sale.id, waived })
      } catch (error) {
        toast.error(getErrorMessage(error, t('sale.waiver.failed')))
      }
    },
    [mutateAsync, sale.id, t],
  )
  const record = useMemo(
    () => ({ id: sale.id, waived: Boolean(sale.margin_waived), pending: isPending }),
    [isPending, sale.id, sale.margin_waived],
  )
  const runContext = useMemo(() => ({ apply }), [apply])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('vehicle_sale', record, definitions, runContext, access, t('sale.title'))
  return (
    <RegistryActionButton
      action={action}
      record={record}
      runContext={runContext}
      access={access}
      variant="outline"
      showIcon={false}
      className="max-sm:min-h-11"
    />
  )
}

/** AUT-3579: what the seller has to do about the tax type of this sale. */
export function VehicleSaleTaxControls({
  sale,
  locked,
  block,
}: {
  sale: VehicleSale | undefined
  locked: boolean
  block: 'unconfirmed' | null
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const waivable = sale?.status === 'DRAFT' && !locked && sale.vehicle_tax_scheme === 'MARGIN'
  const purchaseId = sale?.tax_unconfirmed_purchase_id
  return (
    <>
      {block === 'unconfirmed' && purchaseId ? (
        <Alert data-testid="sale-tax-unconfirmed">
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{t('sale.taxUnconfirmed')}</span>
            {can(access, 'vehicle_stock.read') ? (
              <Link
                to={`/vehicle-stock/purchases/${purchaseId}`}
                className="inline-flex items-center font-medium underline underline-offset-4 max-sm:min-h-11"
              >
                {t('sale.taxUnconfirmedLink')}
              </Link>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {waivable && !block ? <MarginWaiverButton sale={sale} /> : null}
      {sale?.status === 'DRAFT' ? <VehicleSaleTaxCase sale={sale} locked={locked} /> : null}
    </>
  )
}
