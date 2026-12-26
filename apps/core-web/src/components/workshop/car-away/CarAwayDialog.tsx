import type { FormEvent, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

const REASON_ID = 'car-away-disabled-reason'

/** Shell of the three car-away dialogs: title, fields, one primary button with its reason line. */
export function CarAwayDialog({
  title,
  submitLabel,
  reason,
  pending,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  submitLabel: string
  reason: string | null
  pending: boolean
  error: string | null
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!reason && !pending) onSubmit()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit} noValidate>
          {children}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            className="min-h-11 w-full"
            disabled={Boolean(reason) || pending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {submitLabel}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </form>
      </DialogContent>
    </Dialog>
  )
}
