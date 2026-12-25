import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { useEInvoiceSeller, useUpdateEInvoiceSeller, type EInvoiceSeller, type EInvoiceSellerUpdate } from '@/api/e-invoice'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { createEInvoiceActivationAction } from '@/features/actions/e-invoice-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { AddressFields, E_INVOICE_PROFILES, SelectField, TextField, useEInvoiceOptions } from './fields'

const REASON_ID = 'e-invoice-activation-blocked'

/** The facts as the API expects them; `enabled` stays what the caller says. */
function updateOf(draft: Draft, enabled: boolean): EInvoiceSellerUpdate {
  return {
    seller_contact_name: draft.seller_contact_name,
    electronic_address: draft.electronic_address,
    electronic_address_scheme: draft.electronic_address_scheme as EInvoiceSellerUpdate['electronic_address_scheme'],
    payment_means_code: draft.payment_means_code as EInvoiceSellerUpdate['payment_means_code'],
    profile_codes: draft.profile_codes,
    enabled,
  }
}

type Draft = {
  seller_contact_name: string
  electronic_address: string
  electronic_address_scheme: string
  payment_means_code: string
  profile_codes: EInvoiceSellerUpdate['profile_codes']
}

const draftOf = (seller: EInvoiceSeller): Draft => ({
  seller_contact_name: seller.seller_contact_name ?? '',
  electronic_address: seller.electronic_address ?? '',
  electronic_address_scheme: seller.electronic_address_scheme ?? '',
  payment_means_code: seller.payment_means_code ?? '',
  profile_codes: seller.profile_codes as Draft['profile_codes'],
})

function MissingFacts({ seller }: { seller: EInvoiceSeller }) {
  const { t } = useTranslation('common')
  if (seller.missing_fields.length === 0) return null
  return (
    <div role="alert" className="space-y-2 rounded-md border border-warning p-3 text-sm">
      <p className="font-medium">{t('eInvoice.seller.missing')}</p>
      <ul className="list-disc pl-5">
        {seller.missing_fields.map((field) => <li key={field}>{t(`eInvoice.fields.${field}`)}</li>)}
      </ul>
      <Button variant="outline" className="min-h-11" asChild>
        <Link to="/settings/legal-entities">{t('eInvoice.seller.openMasterData')}</Link>
      </Button>
    </div>
  )
}

function SellerForm({ legalEntityId, seller }: { legalEntityId: string; seller: EInvoiceSeller }) {
  const { t } = useTranslation('common')
  const { profiles, paymentMeans } = useEInvoiceOptions()
  const update = useUpdateEInvoiceSeller(legalEntityId)
  const [draft, setDraft] = React.useState(() => draftOf(seller))
  const patch = (next: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...next }))

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    try {
      await update.mutateAsync(updateOf(draft, seller.enabled))
      toast.success(t('eInvoice.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('eInvoice.saveFailed')))
    }
  }

  return (
    <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id="e-invoice-contact" label={t('eInvoice.fields.seller_contact_name')} value={draft.seller_contact_name} onChange={(value) => patch({ seller_contact_name: value })} />
        <SelectField id="e-invoice-payment" label={t('eInvoice.fields.payment_means_code')} value={draft.payment_means_code} options={paymentMeans} emptyLabel={t('eInvoice.none')} onChange={(value) => patch({ payment_means_code: value })} />
        <AddressFields idPrefix="e-invoice-seller" address={draft.electronic_address} scheme={draft.electronic_address_scheme} onAddress={(value) => patch({ electronic_address: value })} onScheme={(value) => patch({ electronic_address_scheme: value })} />
      </div>
      <fieldset className="grid gap-1">
        <legend className="text-sm font-medium">{t('eInvoice.seller.profiles')}</legend>
        {profiles.map((profile) => (
          <Label key={profile.value} className="flex min-h-11 items-center gap-2 font-normal">
            <Checkbox
              checked={draft.profile_codes.includes(profile.value)}
              onCheckedChange={(checked) =>
                patch({
                  profile_codes: E_INVOICE_PROFILES.filter((code) =>
                    code === profile.value ? checked === true : draft.profile_codes.includes(code),
                  ),
                })
              }
            />
            {profile.label}
          </Label>
        ))}
      </fieldset>
      <Button type="submit" className="min-h-11" disabled={update.isPending}>{t('eInvoice.save')}</Button>
    </form>
  )
}

/** Why the switch cannot be turned on, or null. Turning it off is always possible. */
function blockedKey(seller: EInvoiceSeller) {
  if (seller.enabled) return null
  if (!seller.entitled) return 'eInvoice.activation.notEntitled'
  if (seller.profile_codes.length === 0) return 'eInvoice.activation.noProfile'
  if (seller.missing_fields.length > 0) return 'eInvoice.activation.incomplete'
  if (seller.missing_gates.length > 0) return 'eInvoice.activation.noEvidence'
  return null
}

function ActivationDialog({ legalEntityId, seller, open, onOpenChange }: {
  legalEntityId: string
  seller: EInvoiceSeller
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation(['common'])
  const update = useUpdateEInvoiceSeller(legalEntityId)
  const key = blockedKey(seller)
  const reason = key ? t(key) : null

  const confirm = async () => {
    try {
      await update.mutateAsync(updateOf(draftOf(seller), !seller.enabled))
      toast.success(t('eInvoice.saved'))
      onOpenChange(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('eInvoice.saveFailed')))
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(seller.enabled ? 'eInvoice.activation.offTitle' : 'eInvoice.activation.onTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t(seller.enabled ? 'eInvoice.activation.offText' : 'eInvoice.activation.onText')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sm:items-start">
          <AlertDialogCancel className="min-h-11">{t('actions.cancel')}</AlertDialogCancel>
          <div className="grid gap-1">
            <Button
              type="button"
              className="min-h-11"
              data-action-id={ids.financeEInvoiceActivation}
              disabled={reason !== null || update.isPending}
              aria-describedby={reason ? REASON_ID : undefined}
              onClick={() => void confirm()}
            >
              {t(seller.enabled ? 'eInvoice.activation.off' : 'eInvoice.activation.on')}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Seller facts and activation of structured invoices; hidden until the platform entitles the company. */
export function EInvoiceSellerCard({ legalEntityId }: { legalEntityId: string }) {
  const { t } = useTranslation(['common'])
  const access = useActionAccess()
  const { data: seller } = useEInvoiceSeller(legalEntityId)
  const { open, onOpenChange } = useActionDialogParam(ids.financeEInvoiceActivation)
  const action = createEInvoiceActivationAction(t)

  if (!seller || !action.isAllowed(access)) return null
  const visible = seller.entitled || seller.enabled
  return (
    <>
      {visible ? (
        <section className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="e-invoice-seller">
          <SettingsSectionHeading title={t('eInvoice.title')} />
          <p className="text-sm font-medium">{t(seller.enabled ? 'eInvoice.seller.active' : 'eInvoice.seller.inactive')}</p>
          <MissingFacts seller={seller} />
          <SellerForm key={legalEntityId} legalEntityId={legalEntityId} seller={seller} />
          <RegistryActionButton
            action={action}
            record={{}}
            runContext={{ openActivation: () => onOpenChange(true) }}
            access={access}
            variant="outline"
            className="min-h-11 w-fit"
          />
        </section>
      ) : null}
      <ActivationDialog legalEntityId={legalEntityId} seller={seller} open={open} onOpenChange={onOpenChange} />
    </>
  )
}
