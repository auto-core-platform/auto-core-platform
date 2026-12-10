import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { ChoiceOption } from '@/features/booking-requests/accept-options'

/** One radio group of the accept dialog: suggested records (each with a link) and the explicit "new" choice. */
export function BookingAcceptChoice({
  name,
  legend,
  hint,
  options,
  selectedKey,
  onSelect,
  testId,
}: {
  name: string
  legend: string
  hint?: string
  options: ChoiceOption[]
  selectedKey: string | null
  onSelect: (key: string) => void
  testId: string
}) {
  const { t } = useTranslation('workshop')
  return (
    <fieldset className="space-y-2" data-testid={testId}>
      <legend className="text-sm font-medium">{legend}</legend>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      {options.map((option) => (
        <div key={option.key} className="flex items-stretch gap-2">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-md border p-2 text-sm has-[:checked]:border-primary">
            <input
              type="radio"
              name={name}
              className="mt-1"
              checked={selectedKey === option.key}
              onChange={() => onSelect(option.key)}
            />
            <span className="min-w-0 break-words">
              {option.label}
              {option.note ? ` · ${option.note}` : ''}
              {option.detail ? <span className="block text-muted-foreground">{option.detail}</span> : null}
            </span>
          </label>
          {option.href ? (
            <a
              href={option.href}
              target="_blank"
              rel="noreferrer"
              aria-label={`${t('bookingRequests.open')}: ${option.label}`}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-md border text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ))}
    </fieldset>
  )
}
