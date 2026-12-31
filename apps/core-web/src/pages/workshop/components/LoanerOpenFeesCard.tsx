import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { getLoanerBookingCustomerLabel } from '@/api/loaner-vehicles'
import { can } from '@/access/access'
import { useOpenLoanerFees, type OpenLoanerFee } from '@/api/loaner-fees'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { loanerBookingActionId } from '@/features/actions/loaner-actions'
import { createLoanerFeeActions, type LoanerFeeActionContext } from '@/features/actions/loaner-fee-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { LoanerFeeWaiveDialog } from '../LoanerFeeWaiveDialog'
import { useCreateLoanerFeeInvoiceDraft } from '../use-create-loaner-fee-invoice'
import { getLoanerVehicleLabel } from './loaner-overdue'

/** Who bears the open cost, when it is not all the customer's; a mixed loan shows both amounts. */
function FeeBearers({ fee }: { fee: OpenLoanerFee }) {
  const { t } = useTranslation('workshop')
  if (fee.costBearer === 'CUSTOMER') return null
  const house = t(`loaner.cost.bearers.${fee.costBearer as 'GOODWILL' | 'WARRANTY'}`)
  const { amountCents, houseAmountCents } = fee
  const mixed = fee.customerBillable && amountCents !== undefined && houseAmountCents !== undefined
  return (
    <p className='text-muted-foreground'>
      {mixed
        ? `${t('loaner.cost.bearers.CUSTOMER')}: ${formatCurrency((amountCents - houseAmountCents) / 100)} · ${house}: ${formatCurrency(houseAmountCents / 100)}`
        : house}
    </p>
  )
}

function FeeSummary({ fee }: { fee: OpenLoanerFee }) {
  const { t } = useTranslation('workshop')
  const { booking } = fee
  return (
    <div className='min-w-0 space-y-0.5'>
      <p className='font-medium'>
        {getLoanerBookingCustomerLabel(booking)}
        {fee.amountCents === undefined ? null : ` · ${formatCurrency(fee.amountCents / 100)}`}
      </p>
      <p className='text-muted-foreground'>
        {getLoanerVehicleLabel(booking)}
        {booking.returnedAt ? ` · ${t('loaner.fees.returnedAt', { date: formatDateTime(booking.returnedAt) })}` : null}
      </p>
      <FeeBearers fee={fee} />
    </div>
  )
}

/** "Noch zu verrechnen": loaner cost on no order, until it is invoiced or waived. Hidden while nothing is open. */
export function LoanerOpenFeesCard() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useActionAccess()
  // A role without booking access gets no list and no failed request.
  const { data, isError } = useOpenLoanerFees({ enabled: can(access, 'loaner.booking.read') })
  const { createDraft, isPending } = useCreateLoanerFeeInvoiceDraft()
  const [waiveId, setWaiveId] = useState<string | null>(null)
  const definitions = useMemo(() => createLoanerFeeActions(t), [t])
  const record = { id: 'loaner-fees', fees: data?.data ?? [] }
  const runContext: LoanerFeeActionContext = { navigate, invoiceLoanerFee: createDraft, waiveLoanerFee: setWaiveId }
  // A Cmd+K link waits for the list.
  useRegistryActionParam(definitions, data ? record : null, runContext, access)
  const buttonProps = { definitions, record, runContext, access, showIcon: false, className: 'h-11' }

  if (isError) return <p role='alert' className='text-sm text-destructive'>{t('loaner.fees.loadFailed')}</p>
  if (record.fees.length === 0) return null

  return (
    <Card data-testid='loaner-open-fees'>
      <CardHeader>
        <CardTitle>{t('loaner.fees.title')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-2'>
        {record.fees.map((fee) => (
          <div
            key={fee.booking.id}
            data-testid='loaner-open-fee-row'
            className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-base md:text-sm'
          >
            <FeeSummary fee={fee} />
            <div className='flex flex-wrap gap-2'>
              <RegistryActionByIdButton
                {...buttonProps}
                actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerFeeInvoice, fee.booking.id)}
                variant='default'
                disabled={isPending}
                label={t('loaner.fees.invoice')}
              />
              <RegistryActionByIdButton
                {...buttonProps}
                actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerFeeWaive, fee.booking.id)}
                variant='outline'
                label={t('loaner.fees.waive')}
              />
            </div>
          </div>
        ))}
      </CardContent>
      <LoanerFeeWaiveDialog bookingId={waiveId} onClose={() => setWaiveId(null)} />
    </Card>
  )
}
