import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { CancelReason } from '@/api/workshop'
import { Textarea } from '@/components/ui/textarea'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

export const CANCEL_REASONS = ['CUSTOMER_CANCELLED', 'NO_SHOW', 'DUPLICATE', 'OTHER'] as const satisfies readonly CancelReason[]

export interface CancelReasonChoice {
  reason: CancelReason | null
  note: string
  onReasonChange: (reason: CancelReason) => void
  onNoteChange: (note: string) => void
}

/** AUT-4028: one click picks the reason, the note is optional. */
export function CancelOrderReason({ choice, disabled }: { choice: CancelReasonChoice; disabled: boolean }) {
  const { t } = useTranslation('workshop')
  const name = useId()
  const noteId = useId()
  return (
    <div className="space-y-2" data-testid="cancel-order-reason">
      <fieldset aria-required="true">
        <legend className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('cancelUndo.reason')}</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {CANCEL_REASONS.map((value) => (
            <label
              key={value}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent"
            >
              <input
                type="radio"
                name={name}
                className="size-4 shrink-0"
                checked={choice.reason === value}
                disabled={disabled}
                onChange={() => choice.onReasonChange(value)}
              />
              {t(`cancelUndo.reasons.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={noteId} className="text-sm font-medium">{t('cancelUndo.note')}</label>
      <Textarea
        id={noteId}
        rows={2}
        maxLength={500}
        value={choice.note}
        disabled={disabled}
        onChange={(event) => choice.onNoteChange(event.target.value)}
      />
    </div>
  )
}
