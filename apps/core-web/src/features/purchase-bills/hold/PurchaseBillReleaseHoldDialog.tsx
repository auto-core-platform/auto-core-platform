import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReleasePurchaseInvoiceHold } from '@/api/purchase-invoice-hold'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'

/** "Zahlung freigeben": removes the mark, with an optional note for the history (AUT-4911). */
export function PurchaseBillReleaseHoldDialog({ invoiceId, number, onClose }: { invoiceId: string; number: string; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const mutation = useReleasePurchaseInvoiceHold(invoiceId)
  const [note, setNote] = useState('')

  const release = (event: FormEvent) => {
    event.preventDefault()
    if (mutation.isPending) return
    mutation.mutate(note.trim() || null, {
      onSuccess: () => {
        toast.success(t('purchaseBills.hold.released'))
        onClose()
      },
    })
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('purchaseBills.hold.release')}</DialogTitle>
          <p className="text-sm text-muted-foreground">{t('purchaseBills.hold.releaseEffect', { number })}</p>
        </DialogHeader>
        <form onSubmit={release} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="hold-release-note">{t('purchaseBills.hold.note')}</Label>
            <Textarea id="hold-release-note" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          {mutation.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(mutation.error, t('purchaseBills.hold.failed'))}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" className="max-sm:min-h-11" disabled={mutation.isPending} aria-busy={mutation.isPending}>
              {t('purchaseBills.hold.release')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
