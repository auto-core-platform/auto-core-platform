import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { isDiscardedUpdate } from '@/api/customer-conflict'
import { useUpdateCustomer } from '@/api/customers'
import { toastCustomerSaved } from '@/components/customers/customer-values'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { DiscardGuardDialog } from '@/components/ui/discard-changes-dialog'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import { isSameInput } from '@/lib/changed-input'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { customerPhoneNumbers } from '@/lib/phone-digits'
import { cn } from '@/lib/utils'
import type { CustomerDetailResponse } from './customer-detail-model'
import {
  blankPhoneRow,
  findPhoneRowErrors,
  readServerRowErrors,
  rowsToSend,
  toPhoneNumber,
  toPhoneRows,
  type PhoneRow,
  type PhoneRowError,
  type PhoneRowErrors,
} from './customer-phones-draft'

const MAX_PHONES = 5
const MAX_NOTE_LENGTH = 100
const KINDS = ['MOBILE', 'HOME', 'WORK', 'OTHER'] as const

type PhoneRowFieldsProps = {
  row: PhoneRow
  position: number
  preferred: boolean
  /** Name of the radio group over all rows. */
  group: string
  error: PhoneRowError | undefined
  onChange: (patch: Partial<PhoneRow>) => void
  onPrefer: () => void
  onRemove: () => void
}

function PhoneRowFields({ row, position, preferred, group, error, onChange, onPrefer, onRemove }: PhoneRowFieldsProps) {
  const { t } = useTranslation('common')
  const id = useId()
  const message = error ? t(`customerPhones.${error}`) : null
  return (
    <fieldset className='grid min-w-0 gap-3 rounded-md border p-3'>
      <legend className='sr-only'>{t('customerPhones.numberN', { n: position })}</legend>
      <div className='grid gap-1.5'>
        <Label htmlFor={`${id}-phone`} className={REQUIRED_LABEL_CLASS}>{t('customerPhones.number')}</Label>
        <Input
          id={`${id}-phone`}
          type='tel'
          autoComplete='tel'
          aria-required
          className='min-h-11'
          maxLength={CUSTOMER_FIELD_MAX_LENGTH.phone}
          value={row.phone}
          onChange={(event) => onChange({ phone: event.target.value })}
          {...fieldInvalidProps(`${id}-error`, message)}
        />
        <FieldError id={`${id}-error`} message={message} />
      </div>
      <div className='grid grid-cols-2 gap-2'>
        <div className='grid min-w-0 gap-1.5'>
          <Label htmlFor={`${id}-kind`}>{t('customerPhones.kindLabel')}</Label>
          <select
            id={`${id}-kind`}
            className={cn(mobileNativeSelectClass, 'min-h-11')}
            value={row.kind ?? ''}
            onChange={(event) => onChange({ kind: KINDS.find((kind) => kind === event.target.value) ?? null })}
          >
            <option value=''>{t('customerPhones.kind.none')}</option>
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>{t(`customerPhones.kind.${kind}`)}</option>
            ))}
          </select>
        </div>
        <div className='grid min-w-0 gap-1.5'>
          <Label htmlFor={`${id}-note`}>{t('customerPhones.note')}</Label>
          <Input
            id={`${id}-note`}
            className='min-h-11'
            maxLength={MAX_NOTE_LENGTH}
            value={row.note}
            onChange={(event) => onChange({ note: event.target.value })}
          />
        </div>
      </div>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <label className='inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm'>
          <input type='radio' name={group} checked={preferred} onChange={onPrefer} />
          {t('customerPhones.preferred')}
        </label>
        <Button type='button' variant='ghost' size='sm' className='min-h-11' data-action-exempt='ui-state' onClick={onRemove}>
          <Trash2 className='h-4 w-4' aria-hidden='true' />
          {t('customerPhones.remove')}
        </Button>
      </div>
    </fieldset>
  )
}

type PhonesInput = () => readonly [current: unknown, initial: unknown]

type PhonesFormProps = {
  customer: CustomerDetailResponse
  update: ReturnType<typeof useUpdateCustomer>
  onOpenChange: (open: boolean) => void
  onPreferredSaved: (phone: string) => void
  /** Lets the dialog compare the input when it is asked to close. */
  inputRef: RefObject<PhonesInput | null>
}

/** Rows, preferred number and row errors of the editor. */
function usePhoneRows(customer: CustomerDetailResponse) {
  // The numbers as the editor was opened with: the save names them, so a change by someone else is noticed.
  const [stored] = useState(() => customerPhoneNumbers(customer))
  const [rows, setRows] = useState(() => toPhoneRows(stored))
  const [preferredKey, setPreferredKey] = useState(0)
  const [errors, setErrors] = useState<PhoneRowErrors>({})

  return {
    stored,
    rows,
    preferredKey,
    errors,
    setErrors,
    prefer: setPreferredKey,
    change: (key: number, patch: Partial<PhoneRow>) =>
      setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row))),
    add: () => {
      const key = Math.max(-1, ...rows.map((row) => row.key)) + 1
      setRows([...rows, blankPhoneRow(key)])
      if (rows.length === 0) setPreferredKey(key)
    },
    remove: (key: number) => {
      const rest = rows.filter((row) => row.key !== key)
      setRows(rest)
      // The row may have been the twin of another one.
      setErrors({})
      if (key === preferredKey && rest.length > 0) setPreferredKey(rest[0].key)
    },
  }
}

function CustomerPhonesForm({ customer, update, onOpenChange, onPreferredSaved, inputRef }: PhonesFormProps) {
  const { t } = useTranslation('customers')
  const { t: tCommon } = useTranslation('common')
  const group = useId()
  const reasonId = useId()
  const draft = usePhoneRows(customer)
  const { stored, rows, errors, setErrors } = draft
  const sent = rowsToSend(rows, draft.preferredKey)
  const phoneNumbers = sent.map(toPhoneNumber)
  const limitReason = rows.length >= MAX_PHONES ? tCommon('customerPhones.limitReason', { max: MAX_PHONES }) : null

  useEffect(() => {
    inputRef.current = () => [phoneNumbers, stored]
  })

  const showFailure = (error: unknown) => {
    const refused = readServerRowErrors(normalizeApiError(error)?.violations ?? [], sent)
    setErrors(refused)
    if (Object.keys(refused).length === 0) toast.error(getErrorMessage(error, t('detail.updateFailed')))
  }

  const reportPreferred = () => {
    const preferred = phoneNumbers[0]?.phone ?? ''
    if (preferred !== (stored[0]?.phone ?? '')) onPreferredSaved(preferred)
  }

  const save = async () => {
    const found = findPhoneRowErrors(sent, stored)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    if (isSameInput(phoneNumbers, stored)) return onOpenChange(false)
    try {
      const result = await update.mutateAsync({
        id: customer.id,
        data: { phone_numbers: phoneNumbers },
        seen: { phone_numbers: stored },
      })
      toastCustomerSaved(result, t('detail.updated'), t('conflict.kept'))
      onOpenChange(false)
      if (!isDiscardedUpdate(result)) reportPreferred()
    } catch (error) {
      showFailure(error)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save()
  }

  return (
    <form onSubmit={submit} noValidate className='space-y-4'>
      {rows.map((row, index) => (
        <PhoneRowFields
          key={row.key}
          row={row}
          position={index + 1}
          preferred={row.key === draft.preferredKey}
          group={group}
          error={errors[row.key]}
          onChange={(patch) => draft.change(row.key, patch)}
          onPrefer={() => draft.prefer(row.key)}
          onRemove={() => draft.remove(row.key)}
        />
      ))}
      <div className='space-y-1'>
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          data-action-exempt='ui-state'
          disabled={limitReason !== null}
          aria-describedby={disabledReasonDescribedBy(reasonId, limitReason)}
          onClick={draft.add}
        >
          <Plus className='h-4 w-4' aria-hidden='true' />
          {tCommon('customerPhones.add')}
        </Button>
        <DisabledReason id={reasonId} reason={limitReason} />
      </div>
      <DialogFooter className='gap-2 sm:space-x-0'>
        <DialogClose asChild>
          <Button type='button' variant='outline' className='min-h-11'>{tCommon('actions.cancel')}</Button>
        </DialogClose>
        <Button type='submit' className='min-h-11' disabled={update.isPending}>{tCommon('actions.save')}</Button>
      </DialogFooter>
    </form>
  )
}

type CustomerPhonesDialogProps = Pick<PhonesFormProps, 'customer' | 'onOpenChange' | 'onPreferredSaved'> & { open: boolean }

/** AUT-4905: all numbers of the customer in one save, the preferred one marked. */
export function CustomerPhonesDialog({ customer, open, onOpenChange, onPreferredSaved }: CustomerPhonesDialogProps) {
  const { t } = useTranslation('customers')
  const update = useUpdateCustomer()
  const inputRef = useRef<PhonesInput>(null)
  return (
    <DiscardGuardDialog
      isOpen={open}
      onOpenChange={onOpenChange}
      extras={() => inputRef.current?.() ?? [null, null]}
      isLocked={() => update.isPending}
      aria-describedby={undefined}
      className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'
    >
      <DialogHeader>
        <DialogTitle>{t('phones.title')}</DialogTitle>
      </DialogHeader>
      <CustomerPhonesForm
        customer={customer}
        update={update}
        onOpenChange={onOpenChange}
        onPreferredSaved={onPreferredSaved}
        inputRef={inputRef}
      />
    </DiscardGuardDialog>
  )
}
