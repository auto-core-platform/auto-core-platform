import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FOLLOW_UP_OUTCOMES, type FollowUpOutcome } from '@/api/follow-up'
import { useFollowUpLabels } from './follow-up-labels'
import { RequiredFieldError } from './RequiredFieldError'

/** Required result of a contact, with the same words in every contact dialog (AUT-3699). */
export function FollowUpOutcomeField({
  id,
  value,
  onChange,
  attempted,
}: {
  id: string
  value: FollowUpOutcome | ''
  onChange: (value: FollowUpOutcome) => void
  /** True after a submit attempt: an empty field is then marked. */
  attempted: boolean
}) {
  const { t } = useTranslation('vehicles')
  const labels = useFollowUpLabels()
  const errorId = `${id}-error`
  const invalid = attempted && !value
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t('followUp.outcome')}
      </Label>
      <Select value={value} onValueChange={(next) => onChange(next as FollowUpOutcome)}>
        <SelectTrigger
          id={id}
          aria-required
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          className="max-sm:min-h-11 aria-invalid:border-destructive"
        >
          <SelectValue placeholder={t('followUp.outcomePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {FOLLOW_UP_OUTCOMES.map((outcome) => (
            <SelectItem key={outcome} value={outcome}>
              {labels.outcome(outcome)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <RequiredFieldError id={errorId} message={invalid ? t('followUp.outcomeRequired') : undefined} />
    </div>
  )
}
