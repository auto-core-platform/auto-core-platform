import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { NumberField } from '@/components/vehicle-stock/NumberField'

type Props = {
  open: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (purchasePrice: number) => void
}

function PriceForm({ pending, onSubmit }: Pick<Props, 'pending' | 'onSubmit'>) {
  const { t } = useTranslation(['vehicleStock', 'common'])
  const [price, setPrice] = useState('')
  const inputId = useId()
  const reasonId = useId()
  const amount = Number(price)
  const missing = amount > 0 ? null : t('purchase.opening.priceMissingReason')

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (amount > 0 && !pending) onSubmit(amount)
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="space-y-1 text-sm">
        <label htmlFor={inputId} className="text-muted-foreground">
          {t('purchase.opening.priceLabel')} *
        </label>
        <NumberField id={inputId} kind="amount" data-dialog-autofocus aria-required="true" value={price} onValueChange={setPrice} />
      </div>
      <DialogFooter className="items-end">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state">
            {t('common:actions.cancel')}
          </Button>
        </DialogClose>
        <div className="flex flex-col items-start gap-1">
          <Button type="submit" className="min-h-11" disabled={Boolean(missing) || pending} aria-describedby={disabledReasonDescribedBy(reasonId, missing)}>
            {t('purchase.opening.save')}
          </Button>
          <DisabledReason id={reasonId} reason={missing} />
        </div>
      </DialogFooter>
    </form>
  )
}

export function AddPurchasePriceDialog({ open, pending, onOpenChange, onSubmit }: Props) {
  const { t } = useTranslation('vehicleStock')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('purchase.opening.addPrice')}</DialogTitle>
        </DialogHeader>
        <PriceForm pending={pending} onSubmit={onSubmit} />
      </DialogContent>
    </Dialog>
  )
}
