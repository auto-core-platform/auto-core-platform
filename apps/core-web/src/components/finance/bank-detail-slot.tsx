import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

/**
 * Master-detail slot: inline next to the list from `lg` up, a full-screen sheet with a Back button
 * below it (the list and detail would otherwise stack and the detail sits under the whole list).
 */
export function BankDetailSlot({
  compact,
  open,
  remitterName,
  onBack,
  children,
}: {
  compact: boolean
  open: boolean
  remitterName: string | null | undefined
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
      >
        <div className="flex items-center gap-2 border-b border-border py-2 pl-2 pr-16 pt-[calc(0.5rem+env(safe-area-inset-top,0px))]">
          <Button variant="ghost" className="min-h-11" data-testid="bank-detail-back" onClick={onBack}>
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('bankReconciliation.detail.back')}
          </Button>
          <SheetTitle className="min-w-0 truncate text-base">
            {remitterName ?? t('bankReconciliation.unknownRemitter')}
          </SheetTitle>
        </div>
        <SheetDescription className="sr-only">{t('bankReconciliation.detail.a11y')}</SheetDescription>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-[env(safe-area-inset-bottom,0px)]">{children}</div>
      </SheetContent>
    </Sheet>
  )
}
