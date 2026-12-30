import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useRecordCollectionContact, type CollectionContactOutcome, type ReceivableCustomerRow } from '@/api/receivables'
import { FollowUpDayQuickPicks } from '@/components/follow-up/FollowUpDayQuickPicks'
import { RequiredFieldError } from '@/components/follow-up/RequiredFieldError'
import { useRequiredFields } from '@/components/follow-up/required-fields'
import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { COLLECTION_OUTCOMES, useCollectionOutcomeLabel } from './receivable-contact-labels'
import { ReceivableLastContact, ReceivableReachCell } from './receivable-contact-cells'

const NOTE_MAX_LENGTH = 500

function ContactForm({ customer, onClose }: { customer: ReceivableCustomerRow; onClose: () => void }) {
  const { t } = useTranslation(['finance', 'common'])
  const outcomeLabel = useCollectionOutcomeLabel()
  const required = useRequiredFields()
  const record = useRecordCollectionContact()
  const [outcome, setOutcome] = useState<CollectionContactOutcome | ''>('')
  const [note, setNote] = useState('')
  const [followUpOn, setFollowUpOn] = useState('')
  const today = followUpInDays(0)
  const dayInvalid = followUpOn !== '' && followUpOn < today
  const outcomeMissing = required.attempted && !outcome

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (record.isPending) return
    const complete = required.check([
      { id: 'collection-outcome', missing: outcome === '' },
      { id: 'collection-follow-up', missing: dayInvalid },
    ])
    if (!complete || outcome === '') return
    try {
      await record.mutateAsync({
        customerId: customer.customerId,
        outcome,
        note: note.trim() || undefined,
        followUpOn: followUpOn || undefined,
      })
      toast.success(t('finance:receivables.contact.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('finance:receivables.contact.saveFailed')))
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className='space-y-4'>
      <ReceivableReachCell phone={customer.phone} email={customer.email} />
      <ReceivableLastContact contact={customer.lastContact} />
      <div className='space-y-2'>
        <Label htmlFor='collection-outcome' className={REQUIRED_LABEL_CLASS}>
          {t('finance:receivables.contact.outcome')}
        </Label>
        <Select value={outcome} onValueChange={(next) => setOutcome(next as CollectionContactOutcome)}>
          <SelectTrigger id='collection-outcome' aria-required aria-invalid={outcomeMissing} aria-describedby={outcomeMissing ? 'collection-outcome-error' : undefined} className='max-sm:min-h-11 aria-invalid:border-destructive'>
            <SelectValue placeholder={t('finance:receivables.contact.outcomePlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {COLLECTION_OUTCOMES.map((value) => (
              <SelectItem key={value} value={value}>
                {outcomeLabel(value)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <RequiredFieldError id='collection-outcome-error' message={outcomeMissing ? t('finance:receivables.contact.outcomeRequired') : undefined} />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='collection-note'>{t('finance:receivables.contact.note')}</Label>
        <Textarea id='collection-note' rows={3} maxLength={NOTE_MAX_LENGTH} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='collection-follow-up'>{t('finance:receivables.contact.followUpOn')}</Label>
        <FollowUpDayQuickPicks value={followUpOn} onChange={setFollowUpOn} testIdPrefix='collection-follow-up' />
        <DateField id='collection-follow-up' minDate={today} value={followUpOn} aria-invalid={dayInvalid} onChange={setFollowUpOn} />
        {dayInvalid ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('finance:receivables.contact.followUpPast')}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' className='max-sm:min-h-11' onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
        <Button type='submit' className='max-sm:min-h-11' disabled={record.isPending}>
          {record.isPending ? <Loader2 className='mr-2 h-4 w-4 animate-spin' aria-hidden='true' /> : null}
          {record.isPending ? t('common:documentSave.saving') : t('common:actions.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** "Kontakt erfassen": result, note and resubmission day of a collection call (AUT-4207). */
export function ReceivableContactDialog({ customer, onClose }: { customer: ReceivableCustomerRow | null; onClose: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={customer !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-[480px]' aria-describedby={undefined}>
        {customer ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {t('receivables.contact.record')} · {customer.customerName}
              </DialogTitle>
            </DialogHeader>
            <ContactForm key={customer.customerId} customer={customer} onClose={onClose} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
