import { useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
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
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { hasInvalidLines, type SalesOrderForm } from './sales-order-form'
import { findLineProblem, type LineProblem } from './sales-order-line-problem'

type Blocked = { proceed: () => void; problem: LineProblem | null }

function inputText(fieldId: string): string {
  return (document.getElementById(fieldId) as HTMLInputElement | null)?.value ?? ''
}

/**
 * Leaving the detail page with entries the server does not have: saves them first and goes on when that worked.
 * Otherwise (invalid line or failed save) asks; "stay" jumps to the invalid field, "discard" drops the entries.
 */
export function useSalesOrderLeaveGuard(
  form: UseFormReturn<SalesOrderForm>,
  draft: { flush: () => Promise<boolean>; hasUnsavedEntries: () => boolean; discard: () => void },
) {
  const { t } = useTranslation('sales')
  const [blocked, setBlocked] = useState<Blocked | null>(null)
  const focusId = useRef<string | null>(null)

  // An invalid entry can leave the payload unchanged (an unreadable discount is left out): it is unsaved too.
  const hasUnsaved = () =>
    draft.hasUnsavedEntries() || (form.formState.isDirty && hasInvalidLines(form.getValues('items')))

  useUnsavedLeaveGuard(hasUnsaved, (proceed) => {
    // An invalid line makes flush() resolve false without sending anything.
    void draft.flush().then((saved) => {
      if (saved) proceed()
      else setBlocked({ proceed, problem: findLineProblem(form.getValues('items'), inputText) })
    })
  })

  const stay = () => {
    focusId.current = blocked?.problem?.fieldId ?? null
    setBlocked(null)
  }
  const discard = () => {
    focusId.current = null
    draft.discard()
    setBlocked(null)
    blocked?.proceed()
  }

  const problem = blocked?.problem
  const reason = (found: LineProblem) =>
    found.columnKey
      ? t('orders.detail.leave.field', { field: t(found.columnKey), reason: t(found.reasonKey) })
      : t(found.reasonKey)
  return (
    <AlertDialog open={blocked !== null} onOpenChange={(open) => !open && stay()}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (!focusId.current) return
          event.preventDefault()
          const field = document.getElementById(focusId.current)
          // Centred: a plain focus() scrolls only to the viewport edge, behind the phone's bottom navigation.
          field?.scrollIntoView?.({ block: 'center' })
          field?.focus({ preventScroll: true })
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orders.detail.leave.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {problem
              ? t('orders.detail.leave.line', { line: problem.line, reason: reason(problem) })
              : t('orders.detail.leave.saveFailed')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('orders.create.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={discard}>
            {t('orders.create.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
