import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  FOLLOW_UP_OUTCOMES,
  useFollowUpHistory,
  useRecordFollowUp,
  type FollowUpOutcome,
  type FollowUpSubjectType,
} from '@/api/follow-up'
import { getErrorMessage } from '@/lib/error-utils'
import { isBeforeDateInput, todayInputValue } from '@/lib/date-utils'
import { formatDateTime, formatDateUtcMedium } from '@/lib/format'
import { FollowUpHistory } from './FollowUpHistory'
import { useFollowUpLabels } from './follow-up-labels'
import { useFollowUpConsent } from './follow-up-consent'
import { Textarea } from '@/components/ui/textarea'

const NOTE_MAX_LENGTH = 500
const TEXTAREA_CLASS =
  'flex min-h-[60px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm'

type FollowUpDialogProps = {
  subjectType: FollowUpSubjectType
  subjectId: string
  /** Heading of the case, e.g. the plate. */
  caseLabel: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Extra block of the subject (e.g. the call rules of an estimate), shown above the history. */
  extra?: React.ReactNode
  /** Phone consent of the case's customer; set, the dialog records giving or withdrawing it (AUT-3688). */
  phoneConsentAllowed?: boolean
  /** Further cases that the same result is recorded for. */
  alsoSubjectIds?: string[]
}

function OutcomeField({ value, onChange }: { value: FollowUpOutcome | ''; onChange: (value: FollowUpOutcome) => void }) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  return (
    <div className="space-y-2">
      <Label htmlFor="follow-up-outcome">{t('followUp.outcome')}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as FollowUpOutcome)}>
        <SelectTrigger id="follow-up-outcome" className="max-sm:min-h-11">
          <SelectValue placeholder={t('followUp.outcomePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {FOLLOW_UP_OUTCOMES.map((option) => (
            <SelectItem key={option} value={option}>
              {labels.outcome(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Optional resubmission day, with the reason it is refused. */
function ResubmissionDayField({
  value,
  today,
  invalid,
  onChange,
}: {
  value: string
  today: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className="space-y-2">
      <Label htmlFor="follow-up-on">{t('followUp.followUpOn')}</Label>
      <DateField id="follow-up-on" minDate={today} value={value} aria-invalid={invalid} onChange={onChange} />
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t('followUp.followUpOnPast')}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Contact result of one due-list case (result, note, optional resubmission day) with the history of earlier entries.
 * Generic: a due list passes its subject type and id (AUT-1769).
 */
export function FollowUpDialog({ subjectType, subjectId, caseLabel, open, onOpenChange, extra, phoneConsentAllowed, alsoSubjectIds }: FollowUpDialogProps) {
  const { t } = useTranslation(['vehicles', 'common'])
  const [outcome, setOutcome] = useState<FollowUpOutcome | ''>('')
  const [note, setNote] = useState('')
  const [followUpOn, setFollowUpOn] = useState('')
  const consent = useFollowUpConsent(phoneConsentAllowed)
  const today = todayInputValue()
  const record = useRecordFollowUp()
  const history = useFollowUpHistory(subjectType, subjectId, open)
  const dayInvalid = isBeforeDateInput(followUpOn, today)
  const canSubmit = outcome !== '' && !dayInvalid && !record.isPending

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    try {
      await record.mutateAsync({
        subject_type: subjectType,
        subject_id: subjectId,
        outcome,
        note: note.trim() || undefined,
        follow_up_on: followUpOn || undefined,
        ...consent.fields,
        also_subject_ids: alsoSubjectIds?.length ? alsoSubjectIds : undefined,
      })
      toast.success(t('vehicles:followUp.saveSuccess'))
      onOpenChange(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('vehicles:followUp.saveError')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('vehicles:followUp.title')} · {caseLabel}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <OutcomeField value={outcome} onChange={setOutcome} />
          <div className="space-y-2">
            <Label htmlFor="follow-up-note">{t('vehicles:followUp.note')}</Label>
            <Textarea
              id="follow-up-note"
              rows={3}
              maxLength={NOTE_MAX_LENGTH}
              className={TEXTAREA_CLASS}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <ResubmissionDayField value={followUpOn} today={today} invalid={dayInvalid} onChange={setFollowUpOn} />
          {consent.element}
          {extra}
          <FollowUpHistory
            isLoading={history.isLoading}
            isError={history.isError}
            entries={history.data?.data ?? []}
            formatTimestamp={formatDateTime}
            formatDay={(day) => formatDateUtcMedium(`${day}T00:00:00Z`)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" className="max-sm:min-h-11" disabled={!canSubmit}>
              {record.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {record.isPending ? t('common:documentSave.saving') : t('common:actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
