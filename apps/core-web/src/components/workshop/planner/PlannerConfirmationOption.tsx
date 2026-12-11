import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { formatDateTime } from '@/lib/format'
import type { PlannerConfirmationContact } from '@/features/workshop/planner/planner-confirmation'

type PlannerConfirmationOptionProps = {
  visible: boolean
  contact: PlannerConfirmationContact
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  startAt: string
  timezone: string
}

/** "Terminbestätigung senden": email channel with a preview of recipient and time; off when no usable address. */
export function PlannerConfirmationOption({
  visible,
  contact,
  checked,
  onCheckedChange,
  startAt,
  timezone,
}: PlannerConfirmationOptionProps) {
  const { t } = useTranslation('workshop')
  if (!visible) return null
  const unavailableText = (reason: 'noEmail' | 'emailNotConfirmed' | 'noCustomer') => {
    if (reason === 'noEmail') return t('planner.createSheet.confirmation.unavailable.noEmail')
    if (reason === 'emailNotConfirmed') return t('planner.createSheet.confirmation.unavailable.emailNotConfirmed')
    return t('planner.createSheet.confirmation.unavailable.noCustomer')
  }
  const when = startAt ? formatDateTime(startAt, { timeZone: timezone }) : ''
  return (
    <div className="space-y-1" data-testid="planner-confirmation">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
        <Checkbox
          className="h-4 w-4 self-center"
          style={{ minHeight: 0 }}
          checked={contact.eligible && checked}
          disabled={!contact.eligible}
          onCheckedChange={(value) => onCheckedChange(value === true)}
        />
        {t('planner.createSheet.confirmation.label')}
      </label>
      <p className="text-xs text-muted-foreground" data-testid="planner-confirmation-preview">
        {contact.eligible
          ? t('planner.createSheet.confirmation.preview', { email: contact.email, time: when })
          : unavailableText(contact.reason)}
      </p>
    </div>
  )
}
