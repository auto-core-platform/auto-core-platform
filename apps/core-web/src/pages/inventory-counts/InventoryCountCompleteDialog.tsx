import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

type CompleteDialogProps = {
  uncounted: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowUncounted: () => void
  onCompleteAsZero: () => Promise<unknown>
}

/** Asks before completing with uncounted lines: count them as 0, look at them, or go back to counting. */
export function InventoryCountCompleteDialog({ uncounted, open, onOpenChange, onShowUncounted, onCompleteAsZero }: CompleteDialogProps) {
  const { t } = useTranslation('inventory')
  const [pending, setPending] = useState(false)

  const completeAsZero = async () => {
    setPending(true)
    try {
      await onCompleteAsZero()
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventoryCounts.errors.completeFailed')))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('inventoryCounts.complete.title')}</DialogTitle>
        </DialogHeader>
        <p className="text-sm" data-testid="inventory-count-complete-uncounted">
          {t('inventoryCounts.complete.uncounted', { count: uncounted })}
        </p>
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-11 justify-start px-0"
          onClick={() => {
            onShowUncounted()
            onOpenChange(false)
          }}
        >
          {t('inventoryCounts.complete.showUncounted')}
        </Button>
        <DialogFooter className="max-sm:gap-2">
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
            {t('inventoryCounts.complete.back')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={pending} onClick={() => void completeAsZero()}>
            {t('inventoryCounts.complete.asZero')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
