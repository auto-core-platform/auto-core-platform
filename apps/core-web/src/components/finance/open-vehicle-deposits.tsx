import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useOpenVehicleDeposits, usePayBackVehicleDeposit, type OpenVehicleDeposit } from '@/api/receivables'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createVehicleDepositPayBackAction } from '@/features/actions/vehicle-deposit-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

function PayBackButton({ deposit }: { deposit: OpenVehicleDeposit }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutateAsync, isPending } = usePayBackVehicleDeposit()
  const record = { customerName: deposit.customerName, amount: formatCurrency(deposit.amount) }
  const payBack = async () => {
    try {
      await mutateAsync(deposit.id)
      toast.success(t('receivables.deposits.paidBack'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('receivables.deposits.payBackFailed')))
    }
  }
  return (
    <RegistryActionButton
      className="min-h-11"
      variant="outline"
      action={createVehicleDepositPayBackAction(t, record)}
      record={record}
      runContext={{ payBack }}
      access={access}
      loading={isPending}
    />
  )
}

function DepositRow({ deposit, linked }: { deposit: OpenVehicleDeposit; linked: boolean }) {
  const { t } = useTranslation('finance')
  const method = deposit.method
  const methodLabel =
    method === 'CASH' || method === 'CARD' || method === 'BANK_TRANSFER'
      ? t(`receivables.deposits.methods.${method}`)
      : t('receivables.deposits.noMethod')
  const facts = [
    deposit.customerName,
    `${methodLabel} · ${formatIsoDateOnlyLocalized(deposit.receivedOn)}`,
    deposit.receivedByName ? t('receivables.deposits.by', { name: deposit.receivedByName }) : null,
  ].filter(Boolean)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t py-2">
      <div className="min-w-0">
        {linked ? (
          <Link
            to={APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', deposit.vehicleId)}
            className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
          >
            {deposit.vehicleLabel}
          </Link>
        ) : (
          <span className="font-medium">{deposit.vehicleLabel}</span>
        )}
        <p className="break-words text-muted-foreground">{facts.join(' · ')}</p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={deposit.status === 'CUSTOMER_CREDIT' ? 'secondary' : 'outline'}>
          {deposit.status === 'CUSTOMER_CREDIT' ? t('receivables.deposits.credit') : t('receivables.deposits.held')}
        </Badge>
        <span className="font-medium tabular-nums">{formatCurrency(deposit.amount)}</span>
        {deposit.status === 'CUSTOMER_CREDIT' ? <PayBackButton deposit={deposit} /> : null}
      </div>
    </li>
  )
}

/** Money received for cars that are not sold yet: it is in no open item, so accounting sees it here (AUT-4444). */
export function OpenVehicleDeposits() {
  const { t } = useTranslation('finance')
  const linked = can(useAccess(), 'vehicle_stock.read')
  const { data, isError } = useOpenVehicleDeposits()
  if (!data && !isError) return null
  const total = (data ?? []).reduce((sum, deposit) => sum + Number(deposit.amount), 0)
  return (
    <Card data-testid="open-vehicle-deposits">
      <CardContent className="py-2 text-sm">
        {data?.length ? (
          <details>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 font-medium">
              <span>{t('receivables.deposits.title')}</span>
              <span className="text-muted-foreground">
                {t('receivables.deposits.summary', { count: data.length, total: formatCurrency(total) })}
              </span>
            </summary>
            <ul>
              {data.map((deposit) => (
                <DepositRow key={deposit.id} deposit={deposit} linked={linked} />
              ))}
            </ul>
          </details>
        ) : (
          <p className={isError ? 'py-2 text-destructive' : 'py-2 text-muted-foreground'} role={isError ? 'alert' : undefined}>
            {isError ? t('receivables.deposits.failed') : t('receivables.deposits.empty')}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
