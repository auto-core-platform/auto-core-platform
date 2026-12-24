import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

/**
 * Master-detail slot: inline next to the list from `lg` up, a full-screen sheet with a Back button
 * below it (the list and detail would otherwise stack and the detail sits under the whole list).
 */
function counterpartyFallbackKey(transaction: BankTransactionItem | null) {
  return transaction && !transaction.is_credit
    ? 'bankReconciliation.unknownPayee'
    : 'bankReconciliation.unknownRemitter'
}

/** Hands focus to the selected row (or the empty state) once the sheet closes; the row that opened it may be gone. */
function focusSelectedRow(transactionId: string | undefined) {
  const row = Array.from(document.querySelectorAll<HTMLElement>('[data-row-id]')).find(
    (el) => el.dataset.rowId === transactionId,
  )
  ;(row ?? document.querySelector<HTMLElement>('[data-empty-list]'))?.focus()
}

export function BankDetailSlot({
  compact,
  open,
  transaction,
  onBack,
  children,
}: {
  compact: boolean
  open: boolean
  transaction: BankTransactionItem | null
  onBack: () => void
  children: ReactNode
}) {
  const { t } = useTranslation('finance')
  if (!compact) return <>{children}</>
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onBack())}>
      <SheetContent
        side="bottom"
        className="flex h-dvh flex-col gap-0 overflow-hidden p-0 pb-0 data-[state=open]:duration-200"
        data-testid="bank-detail-sheet"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusSelectedRow(transaction?.id)
        }}
      >
        <div className="flex items-center gap-2 border-b border-border py-2 pl-2 pr-16 pt-[calc(0.5rem+env(safe-area-inset-top,0px))]">
          <Button variant="ghost" className="min-h-11" data-testid="bank-detail-back" onClick={onBack}>
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('bankReconciliation.detail.back')}
          </Button>
          <SheetTitle className="min-w-0 truncate text-base">
            {transaction?.remitter_name ?? t(counterpartyFallbackKey(transaction))}
          </SheetTitle>
        </div>
        <SheetDescription className="sr-only">{t('bankReconciliation.detail.a11y')}</SheetDescription>
        <div data-detail-scroll className="min-h-0 flex-1 overflow-y-auto p-3 pb-[env(safe-area-inset-bottom,0px)]">{children}</div>
      </SheetContent>
    </Sheet>
  )
}
