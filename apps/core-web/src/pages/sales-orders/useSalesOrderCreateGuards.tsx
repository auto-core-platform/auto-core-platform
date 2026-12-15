import { useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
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
import type { SalesOrderForm } from './sales-order-form'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'

/**
 * Guards of the create page: "Done" without a customer stays on the page (field error + focus),
 * and leaving with entries that were never saved asks first.
 */
export function useSalesOrderCreateGuards(
  form: UseFormReturn<SalesOrderForm>,
  finish: () => Promise<void>,
  hasUnsavedEntries: () => boolean,
  discardEmptyDraft: () => Promise<boolean>,
) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const customerFieldRef = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState<(() => void) | null>(null)

  // Separate calls: navigate(number) and navigate(string) are distinct overloads.
  const { allowNextPop } = useUnsavedLeaveGuard(hasUnsavedEntries, (proceed) => setPending(() => proceed))
  const go = (target: string | number) => {
    if (typeof target !== 'number') return navigate(target)
    allowNextPop()
    return navigate(target)
  }

  const done = async () => {
    if (!form.getValues('customer_id')) {
      form.setError('customer_id', { type: 'required', message: t('orders.create.customerRequired') })
      customerFieldRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus()
      return
    }
    await finish()
  }

  const leave = async (target: string | number) => {
    if (hasUnsavedEntries()) {
      setPending(() => () => go(target))
      return
    }
    if (await discardEmptyDraft()) go(target)
  }

  const leaveDialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.create.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('orders.create.leave.message')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('orders.create.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            onClick={() => {
              const action = pending
              setPending(null)
              action?.()
            }}
          >
            {t('orders.create.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { customerFieldRef, done, navigate: leave, leaveDialog }
}
