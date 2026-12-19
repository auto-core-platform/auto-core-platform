import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

type CompleteDialogProps = {
  uncounted: number
  /** All lines of the count ("N von M ungezählt"). */
  total: number
  /** Counters who have not reported finished yet (display names). */
  unfinished: readonly string[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onShowUncounted: () => void
  onCompleteAsZero: () => Promise<unknown>
  onComplete: () => Promise<unknown>
}

/** Asks before completing with uncounted lines: count them as 0, look at them, or go back to counting. */
export function InventoryCountCompleteDialog({ uncounted, total, unfinished, open, onOpenChange, onShowUncounted, onCompleteAsZero, onComplete }: CompleteDialogProps) {
  const { t } = useTranslation('inventory')
  const [pending, setPending] = useState(false)

  const completeAsZero = async () => {
    setPending(true)
    try {
      await (uncounted > 0 ? onCompleteAsZero() : onComplete())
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
        {uncounted > 0 ? (
          <p className="text-sm" data-testid="inventory-count-complete-uncounted">
            {t('inventoryCounts.complete.uncounted', { count: uncounted, total })}
          </p>
        ) : null}
        {unfinished.length > 0 ? (
          <div className="text-sm" data-testid="inventory-count-complete-unfinished">
            <p>{t('inventoryCounts.complete.unfinished', { count: unfinished.length })}</p>
            <ul className="list-disc pl-5">
              {unfinished.map((name, index) => (
                <li key={`${name}-${index}`}>{name}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <DialogFooter className="max-sm:gap-2">
          {uncounted > 0 ? (
            <Button
              type="button"
              variant="link"
              className="min-h-11"
              onClick={() => {
                onShowUncounted()
                onOpenChange(false)
              }}
            >
              {t('inventoryCounts.complete.showUncounted')}
            </Button>
          ) : null}
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
            {t('inventoryCounts.complete.back')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={pending} onClick={() => void completeAsZero()}>
            {uncounted > 0 ? t('inventoryCounts.complete.asZero') : t('inventoryCounts.complete.confirmAnyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
