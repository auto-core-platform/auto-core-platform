import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useEInvoiceRecipients, useSaveEInvoiceRecipient, type EInvoiceRecipient, type EInvoiceRecipientUpdate } from '@/api/e-invoice'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { AddressFields, SelectField, TextField, useEInvoiceOptions } from './fields'

const CUSTOMER_TYPES = ['B2C', 'B2B', 'B2G'] as const
const REASON_ID = 'e-invoice-recipient-blocked'

const draftOf = (record: EInvoiceRecipient | undefined) => ({
  customer_type: record?.customer_type ?? '',
  required_profile: record?.required_profile ?? '',
  preferred_profile: record?.preferred_profile ?? '',
  electronic_address: record?.electronic_address ?? '',
  electronic_address_scheme: record?.electronic_address_scheme ?? '',
  buyer_reference: record?.buyer_reference ?? '',
})

function RecipientForm({ customerId, legalEntityId, record, canEdit }: {
  customerId: string
  legalEntityId: string
  record: EInvoiceRecipient | undefined
  canEdit: boolean
}) {
  const { t } = useTranslation('common')
  const { profiles } = useEInvoiceOptions()
  const save = useSaveEInvoiceRecipient(customerId)
  const [draft, setDraft] = React.useState(() => draftOf(record))
  const patch = (next: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...next }))
  const reason = draft.customer_type ? null : t('eInvoice.recipient.typeMissing')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (reason) return
    try {
      await save.mutateAsync({ legal_entity_id: legalEntityId, ...draft } as EInvoiceRecipientUpdate)
      toast.success(t('eInvoice.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('eInvoice.saveFailed')))
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <fieldset disabled={!canEdit} className="grid gap-3">
        <SelectField id="e-invoice-customer-type" required label={t('eInvoice.fields.customer_type')} value={draft.customer_type} options={CUSTOMER_TYPES.map((value) => ({ value, label: t(`eInvoice.customerTypes.${value}`) }))} emptyLabel={t('eInvoice.none')} onChange={(value) => patch({ customer_type: value as typeof draft.customer_type })} />
        <SelectField id="e-invoice-required-profile" label={t('eInvoice.fields.required_profile')} value={draft.required_profile} options={profiles} emptyLabel={t('eInvoice.none')} onChange={(value) => patch({ required_profile: value })} />
        <SelectField id="e-invoice-preferred-profile" label={t('eInvoice.fields.preferred_profile')} value={draft.preferred_profile} options={profiles} emptyLabel={t('eInvoice.none')} onChange={(value) => patch({ preferred_profile: value })} />
        <AddressFields idPrefix="e-invoice-buyer" address={draft.electronic_address} scheme={draft.electronic_address_scheme} onAddress={(value) => patch({ electronic_address: value })} onScheme={(value) => patch({ electronic_address_scheme: value })} />
        <TextField id="e-invoice-buyer-reference" label={t('eInvoice.fields.buyer_reference')} value={draft.buyer_reference} onChange={(value) => patch({ buyer_reference: value })} />
        {canEdit ? (
          <div className="grid gap-1">
            <Button type="submit" className="min-h-11 w-fit" disabled={reason !== null || save.isPending} aria-describedby={reason ? REASON_ID : undefined}>
              {t('eInvoice.save')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        ) : null}
      </fieldset>
    </form>
  )
}

/** Buyer facts for e-invoices, per own company; shown only once a company uses e-invoicing. */
export function EInvoiceRecipientCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation('common')
  const access = useAccess()
  const { data } = useEInvoiceRecipients(customerId)
  const [picked, setPicked] = React.useState('')

  if (!data?.available) return null
  const sellerId = picked || data.sellers[0]?.id || ''
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 shadow-sm" data-testid="e-invoice-recipient">
      <h2 className="font-semibold">{t('eInvoice.title')}</h2>
      {data.sellers.length > 1 ? (
        <SelectField id="e-invoice-seller" label={t('eInvoice.recipient.seller')} value={sellerId} options={data.sellers.map((seller) => ({ value: seller.id, label: seller.name }))} emptyLabel={t('eInvoice.none')} onChange={setPicked} />
      ) : null}
      {sellerId ? (
        <RecipientForm
          key={sellerId}
          customerId={customerId}
          legalEntityId={sellerId}
          record={data.recipients.find((row) => row.legal_entity_id === sellerId)}
          canEdit={can(access, 'customer.update')}
        />
      ) : null}
    </section>
  )
}
