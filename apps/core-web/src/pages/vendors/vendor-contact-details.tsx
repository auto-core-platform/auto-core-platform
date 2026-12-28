import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DialogClose, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DiscardGuardDialog } from '@/components/ui/discard-changes-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Vendor } from '@/api/types'
import { isSameInput } from '@/lib/changed-input'
import { isVendorEmailRefused, vendorEmailSchema } from './vendor-email-field'
import { diffVendorFields, useVendorConflict } from './vendor-concurrent-edit'
import { VendorConflictNotice } from './VendorConflictNotice'
import { useVendorUnsaved } from './vendor-unsaved'
import {
  buildContactsPayload,
  mergeContactRows,
  rowsWithoutNameOrRole,
  toContactsDraft,
  type VendorContact,
  type VendorContactsSave,
} from './vendor-contacts-draft'

const LINK_CLASS =
  'inline-flex items-center gap-2 break-all text-sm text-primary underline-offset-2 hover:underline max-sm:min-h-11 pointer-coarse:min-h-11'

/** `tel:` target without spaces, dashes or brackets. */
export function toTelHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`
}

function ContactLink({ kind, value }: { kind: 'tel' | 'mailto'; value: string }) {
  const Icon = kind === 'tel' ? Phone : Mail
  return (
    <a href={kind === 'tel' ? toTelHref(value) : `mailto:${value}`} className={LINK_CLASS}>
      <Icon className='h-4 w-4 shrink-0 text-muted-foreground' aria-hidden='true' />
      {value}
    </a>
  )
}

function ContactPersonRow({ contact }: { contact: VendorContact }) {
  return (
    <li className='space-y-1 rounded-md border p-3'>
      <div className='text-sm font-medium'>
        {contact.name || contact.role}
        {contact.name && contact.role ? <span className='font-normal text-muted-foreground'> · {contact.role}</span> : null}
      </div>
      {contact.phone ? <ContactLink kind='tel' value={contact.phone} /> : null}
      {contact.email ? <ContactLink kind='mailto' value={contact.email} /> : null}
    </li>
  )
}

type DialogProps = {
  vendor: Vendor
  onSave: (payload: VendorContactsSave) => Promise<void>
}

const BLANK_ROW: VendorContact = { name: '', role: '', phone: '', email: '' }

type ContactRowProps = {
  index: number
  row: VendorContact
  emailError: string | undefined
  /** The row has input but neither name nor role. */
  nameless: boolean
  onChange: (patch: Partial<VendorContact>) => void
  onRemove: () => void
}

function ContactRowFields({ index, row, emailError, nameless, onChange, onRemove }: ContactRowProps) {
  const { t } = useTranslation('finance')
  const person = t('vendors.detail.contacts.personN', { n: index + 1 })
  const nameErrorId = `vendor-contact-name-error-${index}`
  const emailErrorId = `vendor-contact-email-error-${index}`
  const nameProps = nameless ? { 'aria-invalid': true, 'aria-describedby': nameErrorId } : {}
  return (
    <fieldset className='grid gap-2 rounded-md border p-3'>
      <legend className='sr-only'>{person}</legend>
      <Input aria-label={t('vendors.detail.contacts.name')} placeholder={t('vendors.detail.contacts.name')} maxLength={120} {...nameProps} value={row.name} onChange={(e) => onChange({ name: e.target.value })} />
      {nameless && <p id={nameErrorId} role='alert' className='text-xs text-destructive'>{t('vendors.detail.contacts.nameOrRoleRequired')}</p>}
      <Input aria-label={t('vendors.detail.contacts.role')} placeholder={t('vendors.detail.contacts.rolePlaceholder')} maxLength={120} value={row.role ?? ''} onChange={(e) => onChange({ role: e.target.value })} />
      <Input aria-label={`${person}: ${t('vendors.detail.contacts.personPhone')}`} placeholder={t('vendors.detail.contacts.personPhone')} type='tel' maxLength={40} value={row.phone ?? ''} onChange={(e) => onChange({ phone: e.target.value })} />
      <Input aria-label={`${person}: ${t('vendors.detail.contacts.personEmail')}`} placeholder={t('vendors.detail.contacts.personEmail')} type='email' aria-invalid={emailError ? true : undefined} aria-describedby={emailError ? emailErrorId : undefined} value={row.email ?? ''} onChange={(e) => onChange({ email: e.target.value })} />
      {emailError && <p id={emailErrorId} role='alert' className='text-xs text-destructive'>{emailError}</p>}
      <button type='button' className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'justify-self-start')} onClick={onRemove}>
        <Trash2 className='mr-1 h-4 w-4' aria-hidden='true' />
        {t('vendors.detail.contacts.remove')}
      </button>
    </fieldset>
  )
}

function findContactErrors(email: string, rows: VendorContact[], invalid: string) {
  const isValid = (value: string) => vendorEmailSchema(invalid).safeParse(value).success
  const emailError = email.trim() === '' || isValid(email) ? null : invalid
  const rowErrors: Record<number, string> = {}
  rows.forEach((row, index) => {
    if (!isValid(row.email ?? '')) rowErrors[index] = invalid
  })
  const nameless = rowsWithoutNameOrRole(rows)
  const any = emailError !== null || Object.keys(rowErrors).length + nameless.length > 0
  return { email: emailError, rows: rowErrors, nameless, any }
}

type ContactsInput = () => readonly [current: unknown, initial: unknown]

type FormProps = DialogProps & {
  onOpenChange: (open: boolean) => void
  /** Lets the dialog compare the input when it is asked to close. */
  inputRef: RefObject<ContactsInput | null>
}

/** Hands the input to the closing dialog and to the page: browser back and reload reach it while the dialog is open. */
function useContactsUnsaved(
  inputRef: RefObject<ContactsInput | null>,
  current: unknown,
  initial: unknown,
  save: () => Promise<boolean>,
) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    inputRef.current = () => [current, initial]
  })
  return useVendorUnsaved({ title: t('vendors.detail.contacts.dialogTitle'), dirty: !isSameInput(current, initial), save })
}

function VendorContactsDialogForm({ vendor, onOpenChange, onSave, inputRef }: FormProps) {
  const { t } = useTranslation('finance')
  const [base, setBase] = useState(() => toContactsDraft(vendor))
  const [email, setEmail] = useState(base.email)
  const [phone, setPhone] = useState(base.phone)
  const [rows, setRows] = useState<VendorContact[]>(base.rows)
  const conflicts = useVendorConflict(vendor.id)
  const [saving, setSaving] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [rowEmailErrors, setRowEmailErrors] = useState<Record<number, string>>({})

  const [namelessRows, setNamelessRows] = useState<number[]>([])

  const setRow = (index: number, patch: Partial<VendorContact>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  /** Row errors are kept by index, so they are cleared whenever the rows move. */
  const clearRowErrors = () => {
    setRowEmailErrors({})
    setNamelessRows([])
  }
  const removeRow = (index: number) => {
    setRows((current) => current.filter((_, i) => i !== index))
    clearRowErrors()
  }

  /** After a conflict: keeps the input, adds what the other person saved and bases the next save on it. */
  const takeOver = (current: Vendor) => {
    const fresh = toContactsDraft(current)
    setEmail((value) => (value === base.email ? fresh.email : value))
    setPhone((value) => (value === base.phone ? fresh.phone : value))
    setRows((mine) => mergeContactRows(base.rows, mine, fresh.rows))
    clearRowErrors()
    setBase(fresh)
  }

  const invalid = t('vendors.detail.emailInvalid')
  const save = async () => {
    const found = findContactErrors(email, rows, invalid)
    setEmailError(found.email)
    setRowEmailErrors(found.rows)
    setNamelessRows(found.nameless)
    if (found.any) return false
    const changes = diffVendorFields(
      buildContactsPayload(email, phone, rows),
      buildContactsPayload(base.email, base.phone, base.rows),
    )
    conflicts.clear()
    if (changes.isEmpty) {
      onOpenChange(false)
      return true
    }
    setSaving(true)
    try {
      await onSave({ ...changes.data, expected: changes.expected })
      onOpenChange(false)
      return true
    } catch (error: unknown) {
      if (await conflicts.handle(error, takeOver)) return false
      // The caller shows the error toast; the dialog stays open with the entries. A 400 for the vendor e-mail is named at the e-mail field.
      if (isVendorEmailRefused(error)) setEmailError(invalid)
      return false
    } finally {
      setSaving(false)
    }
  }

  const formRef = useContactsUnsaved(inputRef, [email, phone, rows], [base.email, base.phone, base.rows], save)

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      noValidate
      className='grid gap-4 py-2'
    >
      <div className='grid gap-2'>
        <Label htmlFor='vendor-contact-email'>{t('vendors.detail.contacts.email')}</Label>
        <Input id='vendor-contact-email' type='email' aria-invalid={emailError ? true : undefined} aria-describedby={emailError ? 'vendor-contact-email-error' : undefined} value={email} onChange={(e) => setEmail(e.target.value)} />
        {emailError && <p id='vendor-contact-email-error' role='alert' className='text-xs text-destructive'>{emailError}</p>}
      </div>
      <div className='grid gap-2'>
        <Label htmlFor='vendor-contact-phone'>{t('vendors.detail.contacts.phone')}</Label>
        <Input id='vendor-contact-phone' type='tel' maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className='space-y-3'>
        <div className='text-sm font-medium'>{t('vendors.detail.contacts.persons')}</div>
        {rows.map((row, index) => (
          <ContactRowFields
            key={index}
            index={index}
            row={row}
            emailError={rowEmailErrors[index]}
            nameless={namelessRows.includes(index)}
            onChange={(patch) => setRow(index, patch)}
            onRemove={() => removeRow(index)}
          />
        ))}
        <button type='button' className={buttonVariants({ variant: 'outline', size: 'sm' })} onClick={() => setRows((current) => [...current, { ...BLANK_ROW }])}>
          <Plus className='mr-1 h-4 w-4' aria-hidden='true' />
          {t('vendors.detail.contacts.add')}
        </button>
      </div>
      {conflicts.conflict && (
        <VendorConflictNotice
          actor={conflicts.conflict.actor}
          loadFailed={!conflicts.conflict.current}
          values={conflicts.conflict.fields
            .filter((field) => field === 'email' || field === 'phone')
            .map((field) => ({ label: t(`vendors.detail.contacts.${field}`), value: conflicts.conflict?.current?.[field] }))}
          hint={t(conflicts.conflict.fields.includes('contacts') ? 'vendors.detail.conflict.mergedHint' : 'vendors.detail.conflict.resaveHint')}
        />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type='button' variant='outline'>{t('actions.cancel')}</Button>
        </DialogClose>
        <Button type='submit' disabled={saving}>{t('actions.save')}</Button>
      </DialogFooter>
    </form>
  )
}

function VendorContactsDialog({ vendor, onSave }: DialogProps) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const inputRef = useRef<ContactsInput>(null)
  return (
    <DiscardGuardDialog
      isOpen={open}
      onOpenChange={setOpen}
      extras={() => inputRef.current?.() ?? [null, null]}
      className='max-h-[90dvh] overflow-y-auto sm:max-w-[480px]'
      trigger={
        <Button type='button' variant='ghost' size='icon' aria-label={t('vendors.detail.contacts.edit')}>
          <Pencil className='h-4 w-4' aria-hidden='true' />
        </Button>
      }
    >
      <DialogHeader>
        <DialogTitle>{t('vendors.detail.contacts.dialogTitle')}</DialogTitle>
      </DialogHeader>
      <VendorContactsDialogForm vendor={vendor} onSave={onSave} onOpenChange={setOpen} inputRef={inputRef} />
    </DiscardGuardDialog>
  )
}

/** E-mail, switchboard phone and contact persons as `mailto:`/`tel:` links; edited only through the pencil. */
export function VendorContactDetails({ vendor, canEdit, onSave }: { vendor: Vendor; canEdit: boolean; onSave: DialogProps['onSave'] }) {
  const { t } = useTranslation('finance')
  const contacts = vendor.contacts ?? []

  return (
    <div className='space-y-2'>
      <div className='flex items-start justify-between gap-2'>
        <div className='space-y-1'>
          {vendor.email ? <ContactLink kind='mailto' value={vendor.email} /> : null}
          {vendor.phone ? (
            <ContactLink kind='tel' value={vendor.phone} />
          ) : (
            <div className='text-sm text-muted-foreground'>{t('vendors.detail.contacts.noPhone')}</div>
          )}
        </div>
        {canEdit && <VendorContactsDialog vendor={vendor} onSave={onSave} />}
      </div>
      <div className='space-y-2 pt-2 border-t'>
        <div className='text-sm font-medium'>{t('vendors.detail.contacts.persons')}</div>
        {contacts.length === 0 ? (
          <div className='text-sm text-muted-foreground'>{t('vendors.detail.contacts.none')}</div>
        ) : (
          <ul className='space-y-2'>
            {contacts.map((contact, index) => (
              <ContactPersonRow key={`${contact.name}-${index}`} contact={contact} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
