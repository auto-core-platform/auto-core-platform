import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRecordPayerApproval } from '@/api/workshop/payer-approval'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** The calendar day of the browser, as a date field wants it. */
function todayValue(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function initialValues(order: WorkshopOrder) {
  return {
    number: order.payer_approval_number ?? '',
    limit: order.payer_approval_limit_cents == null ? '' : (order.payer_approval_limit_cents / 100).toFixed(2),
    date: order.payer_approval_date?.slice(0, 10) ?? todayValue(),
    name: order.payer_approval_name ?? '',
  }
}

/** "500", "500,5" and "500.50" as the API wants them; null for anything else. */
export function toLimitAmount(value: string): string | null {
  const normalized = value.trim().replace(',', '.')
  if (normalized === '') return ''
  return /^\d{1,8}(\.\d{1,2})?$/.test(normalized) ? Number(normalized).toFixed(2) : null
}

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className='max-sm:h-11' {...props} />
    </div>
  )
}

function ApprovalForm({ order, onDone }: { order: WorkshopOrder; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const record = useRecordPayerApproval()
  const [values, setValues] = useState(() => initialValues(order))
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dateInvalid, setDateInvalid] = useState(false)
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [key]: event.target.value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const limitAmount = toLimitAmount(values.limit)
    if (limitAmount === null) return setError(t('payerApproval.invalidAmount'))
    if (dateInvalid || !values.date || values.name.trim().length < 2) return setError(t('payerApproval.missingFields'))
    setError(null)
    try {
      await record.mutateAsync({ orderId: order.id, number: values.number, limitAmount, date: values.date, name: values.name, file })
      toast.success(t('payerApproval.saved'))
      onDone()
    } catch (failure: unknown) {
      setError(getErrorMessage(failure, t('payerApproval.saveFailed')))
    }
  }

  return (
    <form className='space-y-3' onSubmit={(event) => void submit(event)} noValidate>
      <Field id='payer-approval-number' label={t('payerApproval.number')} value={values.number} maxLength={100} onChange={set('number')} />
      <Field id='payer-approval-limit' label={t('payerApproval.limit')} inputMode='decimal' value={values.limit} onChange={set('limit')} />
      <div className='space-y-1'>
        <Label htmlFor='payer-approval-date'>{`${t('payerApproval.date')} *`}</Label>
        <DateField
          id='payer-approval-date'
          className='max-sm:h-11'
          required
          value={values.date}
          onChange={(date) => setValues((current) => ({ ...current, date }))}
          onInvalidChange={setDateInvalid}
        />
      </div>
      <Field id='payer-approval-name' label={`${t('payerApproval.name')} *`} aria-required value={values.name} maxLength={120} onChange={set('name')} />
      <Field id='payer-approval-file' label={t('payerApproval.file')} type='file' accept='application/pdf' onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      <DialogFooter className='gap-2'>
        <DialogClose asChild>
          <Button type='button' variant='outline' className='min-h-11'>
            {t('payerApproval.cancel')}
          </Button>
        </DialogClose>
        <Button type='submit' className='min-h-11' disabled={record.isPending}>
          {t('payerApproval.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function PayerApprovalDialog({ order, open, onOpenChange }: { order: WorkshopOrder; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-md' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('payerApproval.record')}</DialogTitle>
        </DialogHeader>
        <ApprovalForm order={order} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
