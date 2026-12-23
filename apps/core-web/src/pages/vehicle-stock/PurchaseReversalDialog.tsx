import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Textarea } from '@/components/ui/textarea'

export type PurchaseReversalRequest = { reason: string; correct: boolean }

type Props = {
  open: boolean
  pending: boolean
  /** False when the purchase data cannot start a new draft, e.g. an old record without a valid VIN. */
  canCorrect: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (request: PurchaseReversalRequest) => void
}

function ReversalForm({ pending, canCorrect, onSubmit }: Pick<Props, 'pending' | 'canCorrect' | 'onSubmit'>) {
  const { t } = useTranslation('vehicleStock')
  const [reason, setReason] = useState('')
  const reasonId = useId()
  const hintId = useId()
  const correctId = useId()
  const trimmed = reason.trim()
  const missing = trimmed ? null : t('purchase.reversal.reasonMissing')
  const describedBy = missing ? hintId : undefined
  // A missing reason is shown once, under the primary button.
  const incomplete = canCorrect ? null : t('purchase.reversal.draftIncomplete')

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!trimmed || pending) return
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    onSubmit({ reason: trimmed, correct: submitter?.value === 'correct' })
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="space-y-1 text-sm">
        <label htmlFor={reasonId} className="text-muted-foreground">
          {t('purchase.reversal.reason')} *
        </label>
        <Textarea
          id={reasonId}
          data-dialog-autofocus
          aria-required="true"
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <DialogFooter className="gap-2">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="min-h-11">
            {t('purchase.reversal.keep')}
          </Button>
        </DialogClose>
        <div className="flex flex-col gap-1">
          <Button
            type="submit"
            value="correct"
            variant="outline"
            className="min-h-11"
            disabled={!trimmed || pending || !canCorrect}
            aria-describedby={incomplete ? correctId : describedBy}
          >
            {t('purchase.reversal.confirmCorrect')}
          </Button>
          <DisabledReason id={correctId} reason={incomplete} className="text-center" />
        </div>
        <div className="flex flex-col gap-1">
          <Button type="submit" value="cancel" variant="destructive" className="min-h-11" disabled={!trimmed || pending} aria-describedby={describedBy}>
            {t('purchase.reversal.confirm')}
          </Button>
          <DisabledReason id={hintId} reason={missing} className="text-center" />
        </div>
      </DialogFooter>
    </form>
  )
}

export function PurchaseReversalDialog({ open, pending, canCorrect, onOpenChange, onSubmit }: Props) {
  const { t } = useTranslation('vehicleStock')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center justify-center gap-2 sm:justify-start">
            <DialogTitle>{t('purchase.reversal.title')}</DialogTitle>
            <InfoHint label={t('purchase.reversal.hintLabel')}>{t('purchase.reversal.consequences')}</InfoHint>
          </div>
        </DialogHeader>
        <ReversalForm pending={pending} canCorrect={canCorrect} onSubmit={onSubmit} />
      </DialogContent>
    </Dialog>
  )
}
