import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useInvoiceEInvoice, useUpdateInvoiceEInvoice, type InvoiceEInvoice, type InvoiceEInvoiceUpdate } from '@/api/e-invoice'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { AddressFields, SelectField, TextField, useEInvoiceOptions } from './fields'

const draftOf = (overrides: InvoiceEInvoice['overrides']) => ({
  e_invoice_profile: overrides.e_invoice_profile ?? '',
  electronic_address: overrides.electronic_address ?? '',
  electronic_address_scheme: overrides.electronic_address_scheme ?? '',
  buyer_reference: overrides.buyer_reference ?? '',
  purchase_order_reference: overrides.purchase_order_reference ?? '',
})

function OverrideForm({ invoiceId, data }: { invoiceId: string; data: InvoiceEInvoice }) {
  const { t } = useTranslation('common')
  const { profiles } = useEInvoiceOptions()
  const update = useUpdateInvoiceEInvoice(invoiceId)
  // Typed values are the explicit ones; a new bill-to party only changes what empty fields inherit.
  const [draft, setDraft] = React.useState(() => draftOf(data.overrides))
  const patch = (next: Partial<typeof draft>) => setDraft((prev) => ({ ...prev, ...next }))
  const { defaults } = data
  const inherited = (value: string | null) => (value ? t('eInvoice.invoice.inherited', { value }) : undefined)
  const profileName = profiles.find((profile) => profile.value === defaults.e_invoice_profile)?.label

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    try {
      await update.mutateAsync(draft as InvoiceEInvoiceUpdate)
      toast.success(t('eInvoice.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('eInvoice.saveFailed')))
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id="invoice-e-invoice-profile" label={t('eInvoice.fields.e_invoice_profile')} value={draft.e_invoice_profile} options={profiles} emptyLabel={inherited(profileName ?? null) ?? t('eInvoice.none')} onChange={(value) => patch({ e_invoice_profile: value })} />
        <TextField id="invoice-e-invoice-buyer-reference" label={t('eInvoice.fields.buyer_reference')} value={draft.buyer_reference} placeholder={inherited(defaults.buyer_reference)} onChange={(value) => patch({ buyer_reference: value })} />
        <TextField id="invoice-e-invoice-po" label={t('eInvoice.fields.purchase_order_reference')} value={draft.purchase_order_reference} onChange={(value) => patch({ purchase_order_reference: value })} />
        <AddressFields idPrefix="invoice-e-invoice" address={draft.electronic_address} scheme={draft.electronic_address_scheme} placeholder={inherited(defaults.electronic_address)} onAddress={(value) => patch({ electronic_address: value })} onScheme={(value) => patch({ electronic_address_scheme: value })} />
      </div>
      <Button type="submit" variant="outline" className="min-h-11 w-fit" disabled={update.isPending}>{t('eInvoice.save')}</Button>
    </form>
  )
}

/** E-invoice facts of a draft; shown only where the company or the recipient uses e-invoicing. */
export function InvoiceEInvoiceCard({ invoiceId, customerId }: { invoiceId: string; customerId: string | undefined }) {
  const { t } = useTranslation('common')
  const { data } = useInvoiceEInvoice(invoiceId, customerId)

  if (!data?.relevant) return null
  return (
    <section className="mb-12 space-y-3 rounded-lg border p-4" data-testid="invoice-e-invoice">
      <h2 className="font-semibold">{t('eInvoice.title')}</h2>
      <p className="text-sm text-muted-foreground">
        {data.customer_type
          ? t('eInvoice.invoice.recipient', { type: t(`eInvoice.customerTypes.${data.customer_type}`) })
          : t('eInvoice.invoice.unclassified')}
      </p>
      <OverrideForm invoiceId={invoiceId} data={data} />
    </section>
  )
}
