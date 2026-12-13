import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

type CancelDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCancelCount: (reason: string) => Promise<unknown>
  /** Lines with a counted quantity; they are lost with the void. */
  countedLines: number
}

/** Cancels a count with a mandatory reason; the reason is kept on the count. */
export function InventoryCountCancelDialog({ open, onOpenChange, onCancelCount, countedLines }: CancelDialogProps) {
  const { t } = useTranslation('inventory')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const close = (next: boolean) => {
    if (!next) {
      setReason('')
      setError(null)
    }
    onOpenChange(next)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!reason.trim()) {
      setError(t('inventoryCounts.cancelConfirm.reasonRequired'))
      return
    }
    setPending(true)
    try {
      await onCancelCount(reason.trim())
      close(false)
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t('inventoryCounts.errors.cancelFailed')))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent fullScreenOnPhone className="max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('inventoryCounts.cancelConfirm.title')}</DialogTitle>
            <InfoHint label={t('inventoryCounts.cancelConfirm.hintLabel')}>{t('inventoryCounts.cancelConfirm.discardInfo')}</InfoHint>
          </div>
        </DialogHeader>
        <p className="text-sm" data-testid="inventory-count-cancel-lost">
          {countedLines > 0 ? t('inventoryCounts.cancelConfirm.lostCount', { count: countedLines }) : t('inventoryCounts.cancelConfirm.lostNone')}
        </p>
        <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="inventory-count-cancel-reason">{t('inventoryCounts.cancelConfirm.reasonLabel')}</Label>
            <Input
              id="inventory-count-cancel-reason"
              maxLength={500}
              className="max-sm:min-h-11"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value)
                setError(null)
              }}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="max-sm:gap-2">
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => close(false)}>
              {t('inventoryCounts.cancelConfirm.back')}
            </Button>
            <Button type="submit" variant="destructive" className="max-sm:min-h-11" disabled={pending}>
              {t('inventoryCounts.cancelConfirm.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
