import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenVehicleDeposit, PayBackDepositInput } from '@/api/receivables'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatCurrency } from '@/lib/format'

const METHODS: PayBackDepositInput['method'][] = ['BANK_TRANSFER', 'CASH']

type Props = {
  onCancel: () => void
  onConfirm: (input: PayBackDepositInput) => void
}

function PayBackContent({ deposit, onConfirm }: { deposit: OpenVehicleDeposit } & Pick<Props, 'onConfirm'>) {
  const { t } = useTranslation('finance')
  const [method, setMethod] = useState<PayBackDepositInput['method'] | null>(null)
  const reasonId = useId()
  const reason = method ? null : t('receivables.deposits.payBackBlocked')
  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('receivables.deposits.payBackTitle')}</AlertDialogTitle>
        <AlertDialogDescription>
          {t('receivables.deposits.payBackDescription', { amount: formatCurrency(deposit.amount), name: deposit.customerName })}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <fieldset aria-required="true">
        <legend className={`mb-1 text-xs text-muted-foreground ${REQUIRED_LABEL_CLASS}`}>
          {t('receivables.deposits.payBackMethod')}
        </legend>
        <div className="flex flex-wrap gap-x-4">
          {METHODS.map((option) => (
            <label key={option} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="radio"
                name="deposit-pay-back-method"
                className="h-4 w-4 accent-primary"
                checked={method === option}
                onChange={() => setMethod(option)}
              />
              {t(`receivables.deposits.payBackMethods.${option}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <AlertDialogFooter>
        <AlertDialogCancel className="h-11 md:h-9">{t('receivables.deposits.cancel')}</AlertDialogCancel>
        <div className="flex flex-col gap-1">
          <AlertDialogAction
            className="h-11 md:h-9"
            disabled={reason !== null}
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            onClick={() => method && onConfirm({ depositId: deposit.id, method })}
          >
            {t('receivables.deposits.payBack')}
          </AlertDialogAction>
          <DisabledReason id={reasonId} reason={reason} />
        </div>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

/** Asks how a kept credit goes back (AUT-4688); open while `deposit` is set, and fresh for each one. */
export function PayBackDepositDialog({ deposit, onCancel, onConfirm }: { deposit: OpenVehicleDeposit | null } & Props) {
  return (
    <AlertDialog open={deposit !== null} onOpenChange={(open) => !open && onCancel()}>
      {deposit ? <PayBackContent key={deposit.id} deposit={deposit} onConfirm={onConfirm} /> : null}
    </AlertDialog>
  )
}
