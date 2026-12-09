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
  const [leaveTarget, setLeaveTarget] = useState<string | number | null>(null)

  // Separate calls: navigate(number) and navigate(string) are distinct overloads.
  const go = (target: string | number) => (typeof target === 'number' ? navigate(target) : navigate(target))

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
      setLeaveTarget(target)
      return
    }
    if (await discardEmptyDraft()) go(target)
  }

  const leaveDialog = (
    <AlertDialog open={leaveTarget !== null} onOpenChange={(open) => !open && setLeaveTarget(null)}>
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
              const target = leaveTarget
              setLeaveTarget(null)
              if (target !== null) go(target)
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
