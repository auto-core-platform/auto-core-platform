import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { EstimateFormBlocker } from '@/features/workshop/workshop-estimate-decision'

/** The amount of the estimate dialogs. A wrong amount turns the line below into an error that names the right one. */
export function GrossAmountField({
  id,
  label,
  value,
  onChange,
  error,
  hint,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error: string | null
  hint?: string
}) {
  const note = error ?? hint
  const noteId = `${id}-note`
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error !== null}
        aria-describedby={note ? noteId : undefined}
        className="aria-[invalid=true]:border-destructive"
      />
      {note && (
        <p id={noteId} aria-live="polite" className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {note}
        </p>
      )}
    </div>
  )
}

/** The save button of an estimate dialog, with the reason it is locked directly below. */
export function SubmitWithReason({
  id,
  label,
  blocker,
  busy,
}: {
  id: string
  label: string
  blocker: EstimateFormBlocker | null
  busy: boolean
}) {
  const { t } = useTranslation('workshop')
  const reason = blocker ? t(`estimateDecision.blocked.${blocker}`) : null
  return (
    <div className="flex flex-col gap-1">
      <Button type="submit" disabled={blocker !== null || busy} aria-describedby={disabledReasonDescribedBy(id, reason)}>
        {label}
      </Button>
      <DisabledReason id={id} reason={reason} className="text-center" />
    </div>
  )
}
