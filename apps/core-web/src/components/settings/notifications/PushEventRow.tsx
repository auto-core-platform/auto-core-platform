import { useTranslation } from 'react-i18next'

import type { PUSH_USER_EVENT_TYPES } from '@/api/push'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type OfferedEvent = (typeof PUSH_USER_EVENT_TYPES)[number]

interface PushEventRowProps {
  event: OfferedEvent
  checked: boolean
  /** False when the user's role is not among the recipients of this event. */
  receivable: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

/** One event: label, who gets it and, for a user outside that group, why the box is off. */
export function PushEventRow({ event, checked, receivable, disabled, onChange }: PushEventRowProps) {
  const { t } = useTranslation('settings')
  // An already saved choice stays removable, even when the role no longer matches.
  const locked = !receivable && !checked
  const id = `push-event-${event}`
  return (
    <div className="flex min-h-11 items-start gap-3">
      <Checkbox
        id={id}
        className="mt-3"
        checked={checked}
        disabled={disabled || locked}
        aria-describedby={`${id}-who`}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <div className="grid gap-0.5 py-2">
        <Label htmlFor={id} className="cursor-pointer">
          {t(`notifications.events.${event}.label`)}
        </Label>
        <p id={`${id}-who`} className="text-sm text-muted-foreground">
          {t('notifications.events.recipientsLine', { who: t(`notifications.events.recipients.${event}`) })}
          {receivable ? null : ` ${t('notifications.events.notRecipient')}`}
        </p>
      </div>
    </div>
  )
}
