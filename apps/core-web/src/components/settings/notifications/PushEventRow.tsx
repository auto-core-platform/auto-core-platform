import { useTranslation } from 'react-i18next'

import type { PUSH_USER_EVENT_TYPES } from '@/api/push'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type OfferedEvent = (typeof PUSH_USER_EVENT_TYPES)[number]

/** Events that reach people at the source site of a stock transfer, not at an order site (AUT-3555). */
const SOURCE_SITE_EVENTS: ReadonlySet<OfferedEvent> = new Set(['STOCK_TRANSFER_CANCELLED', 'STOCK_TRANSFER_DISCREPANCY'])

interface PushEventRowProps {
  event: OfferedEvent
  checked: boolean
  /** False when the user's role is not among the recipients of this event: the box is locked. */
  receivable: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

/** One event: label and who gets it. The whole row is the 44px tap target; a locked box is explained once by the card. */
export function PushEventRow({ event, checked, receivable, disabled, onChange }: PushEventRowProps) {
  const { t } = useTranslation('settings')
  // An already saved choice stays removable, even when the role no longer matches.
  const locked = !receivable && !checked
  const id = `push-event-${event}`
  return (
    <Label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 font-normal">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled || locked}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium leading-snug">{t(`notifications.events.${event}.label`)}</span>
        <span className="text-sm text-muted-foreground">
          {t(`notifications.events.${SOURCE_SITE_EVENTS.has(event) ? 'recipientsLineSource' : 'recipientsLine'}`, { who: t(`notifications.events.recipients.${event}`) })}
        </span>
      </span>
    </Label>
  )
}
