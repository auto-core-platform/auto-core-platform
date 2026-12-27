import type { FormEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'

/** The frame of every supplier-return dialog: form, one submit button with its reason, cancel. */
export function ReturnDialog({ title, submitLabel, reason, pending, onSubmit, onClose, children }: {
  title: string
  submitLabel: string
  /** Why the form cannot be saved yet; null when it can. */
  reason: string | null
  pending: boolean
  onSubmit: () => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useTranslation('finance')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason || pending) return
    try {
      await onSubmit()
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className='space-y-4'>
          {children}
          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <div className='grid gap-1 sm:justify-items-end'>
              <Button type='submit' className='min-h-11' disabled={Boolean(reason) || pending} aria-describedby={disabledReasonDescribedBy('supplier-return-reason', reason)}>
                {submitLabel}
              </Button>
              <DisabledReason id='supplier-return-reason' reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function TextField({ id, label, value, onChange, required = false, type = 'text', inputMode }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  type?: 'text' | 'email' | 'number'
  inputMode?: 'decimal' | 'numeric'
}) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{label}</Label>
      <Input id={id} type={type} inputMode={inputMode} className='min-h-11' aria-required={required || undefined} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}
