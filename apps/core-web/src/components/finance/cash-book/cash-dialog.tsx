import { useId, type ReactNode } from 'react'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

/** One cash book step: fields, then one button with the reason it is disabled. Mounted only while open. */
export function CashDialog({
  title,
  hint,
  submitLabel,
  reason,
  pending,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  hint?: { label: string; text: string }
  submitLabel: string
  reason: string | null
  pending: boolean
  error: string | null
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  const reasonId = useId()
  return (
    <Dialog open onOpenChange={(open) => (open || pending ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]" aria-describedby={undefined}>
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{title}</DialogTitle>
            {hint ? <InfoHint label={hint.label}>{hint.text}</InfoHint> : null}
          </div>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3"
          onSubmit={guardDateTextSubmit(() => {
            if (!reason && !pending) onSubmit()
          })}
        >
          {children}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="flex-col gap-1 sm:flex-col sm:space-x-0">
            <Button
              type="submit"
              className="min-h-11"
              disabled={Boolean(reason) || pending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            >
              {submitLabel}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TextField({
  label,
  value,
  onChange,
  required = true,
  maxLength = 200,
  onBlur,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  maxLength?: number
  onBlur?: () => void
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      <Input
        id={id}
        className="min-h-11"
        maxLength={maxLength}
        aria-required={required || undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
    </div>
  )
}

export function AmountField({
  label,
  value,
  onChange,
  required = true,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>
        {label}
      </Label>
      <MoneyInput id={id} className="min-h-11" aria-required={required || undefined} value={value} onValueChange={onChange} />
    </div>
  )
}

export function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <select
        id={id}
        aria-required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}
