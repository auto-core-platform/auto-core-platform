import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  useOpenVehicleDeposits,
  usePayBackVehicleDeposit,
  type OpenVehicleDeposit,
  type PayBackDepositInput,
} from '@/api/receivables'
import { PayBackDepositDialog } from '@/components/finance/pay-back-deposit-dialog'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import {
  createVehicleDepositPayBackAction,
  vehicleDepositPayBackId,
  type VehicleDepositPayBackContext,
  type VehicleDepositPayBackRecord,
} from '@/features/actions/vehicle-deposit-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'

type PayBack = {
  definitions: ReturnType<typeof createVehicleDepositPayBackAction>[]
  record: VehicleDepositPayBackRecord
  context: VehicleDepositPayBackContext
  pendingId: string | undefined
  /** The deposit the dialog is asking about. */
  asked: OpenVehicleDeposit | null
  close: () => void
  confirm: (input: PayBackDepositInput) => void
}

/** Paying back a kept credit: the row buttons and Cmd+K run the same definition. */
function usePayBack(deposits: OpenVehicleDeposit[] | undefined): PayBack {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { mutateAsync, isPending, variables } = usePayBackVehicleDeposit()
  const [askedId, setAskedId] = useState<string | null>(null)
  const definitions = useMemo(() => [createVehicleDepositPayBackAction(t)], [t])
  const record = useMemo(
    () => ({ deposits: (deposits ?? []).filter((deposit) => deposit.status === 'CUSTOMER_CREDIT') }),
    [deposits],
  )
  const context = useMemo(() => ({ ask: setAskedId }), [])
  usePublishPageActions(definitions, record, context, access)
  const confirm = async (input: PayBackDepositInput) => {
    setAskedId(null)
    try {
      await mutateAsync(input)
      toast.success(t('receivables.deposits.paidBack'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('receivables.deposits.payBackFailed')))
    }
  }
  const asked = deposits?.find((deposit) => deposit.id === askedId && deposit.status === 'CUSTOMER_CREDIT') ?? null
  return {
    definitions,
    record,
    context,
    pendingId: isPending ? variables?.depositId : undefined,
    asked,
    close: () => setAskedId(null),
    confirm: (input) => void confirm(input),
  }
}

/** Whether the money is held or kept as credit and, for cash or card at an ACP register site, that no register has it. */
function DepositBadges({ deposit }: { deposit: OpenVehicleDeposit }) {
  const { t } = useTranslation('finance')
  const credit = deposit.status === 'CUSTOMER_CREDIT'
  return (
    <>
      {deposit.outsideRegister ? <Badge variant="secondary">{t('receivables.deposits.outsideRegister')}</Badge> : null}
      <Badge variant={credit ? 'secondary' : 'outline'}>
        {credit ? t('receivables.deposits.credit') : t('receivables.deposits.held')}
      </Badge>
    </>
  )
}

function DepositRow({ deposit, linked, payBack }: { deposit: OpenVehicleDeposit; linked: boolean; payBack: PayBack }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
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
      <div className="flex flex-wrap items-center justify-end gap-2">
        <DepositBadges deposit={deposit} />
        <span className="font-medium tabular-nums">{formatCurrency(deposit.amount)}</span>
        {deposit.status === 'CUSTOMER_CREDIT' ? (
          <RegistryActionByIdButton
            className="min-h-11"
            variant="outline"
            definitions={payBack.definitions}
            actionId={vehicleDepositPayBackId(deposit.id)}
            label={t('receivables.deposits.payBack')}
            record={payBack.record}
            runContext={payBack.context}
            access={access}
            loading={payBack.pendingId === deposit.id}
          />
        ) : null}
      </div>
    </li>
  )
}

/** Money received for cars that are not sold yet: it is in no open item, so accounting sees it here (AUT-4444). */
export function OpenVehicleDeposits() {
  const { t } = useTranslation('finance')
  const linked = can(useAccess(), 'vehicle_stock.read')
  const { data, isError } = useOpenVehicleDeposits()
  const payBack = usePayBack(data)
  if (!data && !isError) return null
  const total = (data ?? []).reduce((sum, deposit) => sum + Number(deposit.amount), 0)
  return (
    <Card data-testid="open-vehicle-deposits">
      <PayBackDepositDialog deposit={payBack.asked} onCancel={payBack.close} onConfirm={payBack.confirm} />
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
                <DepositRow key={deposit.id} deposit={deposit} linked={linked} payBack={payBack} />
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
