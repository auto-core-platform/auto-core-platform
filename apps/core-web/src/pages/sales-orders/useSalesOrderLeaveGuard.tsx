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
import type { SalesOrderForm } from './sales-order-form'
import { findLineProblem, type LineProblem } from './sales-order-line-problem'

type Blocked = { proceed: () => void; problem: LineProblem | null }

function inputText(fieldId: string): string {
  return (document.getElementById(fieldId) as HTMLInputElement | null)?.value ?? ''
}

/**
 * Leaving the detail page inside the app (or by reload) with lines the server does not have: a pending save is sent
 * first and the navigation waits for it. When it cannot be saved (conflict, failed save, invalid line), the user is
 * asked; "stay" jumps to the invalid field, "discard" drops the entries.
 */
export function useSalesOrderLeaveGuard(
  form: UseFormReturn<SalesOrderForm>,
  draft: {
    /** A merged conflict waits for the user: saving on the way out is not possible. */
    held: boolean
    flush: () => Promise<boolean>
    hasUnsavedEntries: () => boolean
    discardOnLeave: () => void
  },
) {
  const { t } = useTranslation('sales')
  const [blocked, setBlocked] = useState<Blocked | null>(null)
  const focusId = useRef<string | null>(null)

  /** Latest navigation asked for while the save is awaited; a second tap replaces the first. */
  const requested = useRef<(() => void) | null>(null)

  const ask = (proceed: () => void) =>
    setBlocked({ proceed, problem: findLineProblem(form.getValues('items'), inputText) })

  const saveThenProceed = async (proceed: () => void) => {
    const waiting = requested.current !== null
    requested.current = proceed
    if (waiting) return
    // An invalid line makes flush() resolve false without sending anything.
    const saved = await draft.flush()
    const action = requested.current
    requested.current = null
    if (saved) action()
    else ask(action)
  }

  useUnsavedLeaveGuard(draft.hasUnsavedEntries, (proceed) => {
    if (draft.held) ask(proceed)
    else void saveThenProceed(proceed)
  })

  const stay = () => {
    focusId.current = blocked?.problem?.fieldId ?? null
    setBlocked(null)
  }
  const discard = () => {
    focusId.current = null
    draft.discardOnLeave()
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
              : t(draft.held ? 'orders.detail.leave.message' : 'orders.detail.leave.saveFailed')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('orders.detail.leave.stay')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={discard}>
            {t('orders.detail.leave.discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
