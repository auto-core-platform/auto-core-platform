import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Vendor } from '@/api/types'

type VendorContact = NonNullable<Vendor['contacts']>[number]

export type VendorContactsSave = {
  email: string
  phone: string | null
  contacts: Array<{ name: string; role: string | null; phone: string | null; email: string | null }>
}

const LINK_CLASS =
  'inline-flex items-center gap-2 break-all text-sm text-primary underline-offset-2 hover:underline max-sm:min-h-11 pointer-coarse:min-h-11'

/** `tel:` target without spaces, dashes or brackets. */
export function toTelHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`
}

function blankToNull(value: string | null | undefined) {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed : null
}

/** Drops empty rows and blank optional fields before the contact list is sent. */
export function buildContactsPayload(
  email: string,
  phone: string,
  rows: VendorContact[],
): VendorContactsSave {
  return {
    email: email.trim(),
    phone: blankToNull(phone),
    contacts: rows
      .filter((row) => row.name.trim() !== '')
      .map((row) => ({
        name: row.name.trim(),
        role: blankToNull(row.role),
        phone: blankToNull(row.phone),
        email: blankToNull(row.email),
      })),
  }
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
        {contact.name}
        {contact.role ? <span className='font-normal text-muted-foreground'> · {contact.role}</span> : null}
      </div>
      {contact.phone ? <ContactLink kind='tel' value={contact.phone} /> : null}
      {contact.email ? <ContactLink kind='mailto' value={contact.email} /> : null}
    </li>
  )
}

type DialogProps = {
  vendor: Vendor
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (payload: VendorContactsSave) => Promise<void>
}

const BLANK_ROW: VendorContact = { name: '', role: '', phone: '', email: '' }

function VendorContactsDialogForm({ vendor, onOpenChange, onSave }: Omit<DialogProps, 'open'>) {
  const { t } = useTranslation('finance')
  const [email, setEmail] = useState(vendor.email)
  const [phone, setPhone] = useState(vendor.phone ?? '')
  const [rows, setRows] = useState<VendorContact[]>(vendor.contacts ?? [])
  const [saving, setSaving] = useState(false)

  const setRow = (index: number, patch: Partial<VendorContact>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    try {
      await onSave(buildContactsPayload(email, phone, rows))
      onOpenChange(false)
    } catch {
      // The caller shows the error toast; the dialog stays open with the entries.
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className='grid gap-4 py-2'>
      <div className='grid gap-2'>
        <Label htmlFor='vendor-contact-email'>{t('vendors.detail.contacts.email')}</Label>
        <Input id='vendor-contact-email' type='email' required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className='grid gap-2'>
        <Label htmlFor='vendor-contact-phone'>{t('vendors.detail.contacts.phone')}</Label>
        <Input id='vendor-contact-phone' type='tel' maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className='space-y-3'>
        <div className='text-sm font-medium'>{t('vendors.detail.contacts.persons')}</div>
        {rows.map((row, index) => (
          <fieldset key={index} className='grid gap-2 rounded-md border p-3'>
            <legend className='sr-only'>{t('vendors.detail.contacts.personN', { n: index + 1 })}</legend>
            <Input aria-label={t('vendors.detail.contacts.name')} placeholder={t('vendors.detail.contacts.name')} maxLength={120} required value={row.name} onChange={(e) => setRow(index, { name: e.target.value })} />
            <Input aria-label={t('vendors.detail.contacts.role')} placeholder={t('vendors.detail.contacts.rolePlaceholder')} maxLength={120} value={row.role ?? ''} onChange={(e) => setRow(index, { role: e.target.value })} />
            <Input aria-label={t('vendors.detail.contacts.phone')} placeholder={t('vendors.detail.contacts.phone')} type='tel' maxLength={40} value={row.phone ?? ''} onChange={(e) => setRow(index, { phone: e.target.value })} />
            <Input aria-label={t('vendors.detail.contacts.email')} placeholder={t('vendors.detail.contacts.email')} type='email' value={row.email ?? ''} onChange={(e) => setRow(index, { email: e.target.value })} />
            <Button type='button' variant='ghost' size='sm' className='justify-self-start' onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>
              <Trash2 className='mr-1 h-4 w-4' aria-hidden='true' />
              {t('vendors.detail.contacts.remove')}
            </Button>
          </fieldset>
        ))}
        <Button type='button' variant='outline' size='sm' onClick={() => setRows((current) => [...current, { ...BLANK_ROW }])}>
          <Plus className='mr-1 h-4 w-4' aria-hidden='true' />
          {t('vendors.detail.contacts.add')}
        </Button>
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={() => onOpenChange(false)}>{t('actions.cancel')}</Button>
        <Button type='submit' disabled={saving}>{t('actions.save')}</Button>
      </DialogFooter>
    </form>
  )
}

function VendorContactsDialog({ open, onOpenChange, ...rest }: DialogProps) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-[480px]'>
        <DialogHeader>
          <DialogTitle>{t('vendors.detail.contacts.dialogTitle')}</DialogTitle>
        </DialogHeader>
        <VendorContactsDialogForm {...rest} onOpenChange={onOpenChange} />
      </DialogContent>
    </Dialog>
  )
}

/** E-mail, switchboard phone and contact persons as `mailto:`/`tel:` links; edited only through the pencil. */
export function VendorContactDetails({ vendor, onSave }: { vendor: Vendor; onSave: DialogProps['onSave'] }) {
  const { t } = useTranslation('finance')
  const [editing, setEditing] = useState(false)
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
        <Button type='button' variant='ghost' size='icon' aria-label={t('vendors.detail.contacts.edit')} onClick={() => setEditing(true)}>
          <Pencil className='h-4 w-4' aria-hidden='true' />
        </Button>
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
      {editing ? (
        <VendorContactsDialog vendor={vendor} open onOpenChange={setEditing} onSave={onSave} />
      ) : null}
    </div>
  )
}
