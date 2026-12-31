import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useChangeCollectiveRecipient } from '@/api/collective-invoice'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

type Customer = { id: string; name: string }

type Props = {
  creditNoteId: string
  /** The recipient all open deliveries have now; left out when they differ. */
  current: Customer | undefined
  onClose: () => void
}

/** AUT-4541: another invoice recipient for all deliveries of the note that are still open. After an error the choice stays. */
export function CreditNoteRecipientDialog({ creditNoteId, current, onClose }: Props) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const change = useChangeCollectiveRecipient()
  const [recipient, setRecipient] = useState<Customer | null>(null)
  const reason = recipient ? null : t('creditNotes.detail.changeRecipient.missing')

  const submit = async () => {
    if (!recipient) return
    try {
      await change.mutateAsync({ creditNoteId, recipientCustomerId: recipient.id })
      toast.success(t('creditNotes.detail.changeRecipient.done'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.detail.changeRecipient.failed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) onClose() }}>
      <DialogContent aria-describedby={undefined} data-testid="credit-note-recipient-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('creditNotes.detail.changeRecipient.action')}</DialogTitle>
            <InfoHint label={t('creditNotes.detail.changeRecipient.infoLabel')}>{t('creditNotes.detail.changeRecipient.infoText')}</InfoHint>
          </div>
        </DialogHeader>
        <div className="min-w-0 space-y-2">
          {current ? <p className="break-words text-sm text-muted-foreground">{t('creditNotes.detail.changeRecipient.current', { name: current.name })}</p> : null}
          {/* The picker names itself; this is its visible label. */}
          <p className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`} aria-hidden="true">{t('creditNotes.detail.changeRecipient.label')}</p>
          <BillToCustomerPicker
            required
            value={recipient}
            excludeId={current?.id}
            disabled={change.isPending}
            labels={{
              none: t('creditNotes.detail.changeRecipient.none'),
              search: t('creditNotes.detail.changeRecipient.search'),
              loading: t('creditNotes.detail.changeRecipient.loading'),
              empty: t('creditNotes.detail.changeRecipient.empty'),
              clear: t('creditNotes.detail.changeRecipient.clear'),
              ariaLabel: t('creditNotes.detail.changeRecipient.label'),
            }}
            onChange={setRecipient}
          />
        </div>
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" disabled={change.isPending} onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={change.isPending}
              label={t('creditNotes.detail.changeRecipient.submit')}
              className="max-sm:min-h-11"
              disabled={reason !== null}
              describedBy={disabledReasonDescribedBy(reasonId, reason)}
              onClick={() => void submit()}
            />
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
