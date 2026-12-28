import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ExternalLink } from 'lucide-react'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TimeField } from '@/components/ui/time-field'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { diffVendorFields, useVendorConflict, useVendorFieldDraft } from './vendor-concurrent-edit'
import { VendorConflictNotice } from './VendorConflictNotice'
import { VendorExtraAddresses } from './VendorExtraAddresses'
import { useVendorSaveEntry } from './vendor-save-bar-context'
import { useVendorUnsaved } from './vendor-unsaved'
import { VendorUnsavedBadge } from './VendorUnsavedGuard'
import {
  FIELD_BY_PAYLOAD_KEY,
  addressText,
  invalidOrderingField,
  isPortalUrl,
  parseAddressRows,
  toOrderingDraft,
  toOrderingPayload,
  type VendorOrderingField,
  type VendorOrderingPayload,
} from './vendor-ordering'

/** Lead time, order cut-off, portal link and further addresses of a supplier (AUT-3723). All optional. */
export function VendorOrderingCard({ vendor, canEdit }: { vendor: Vendor; canEdit: boolean }) {
  const { t } = useTranslation('finance')
  const updateVendor = useUpdateVendor()
  const { draft, base, setField, reset, rebase } = useVendorFieldDraft(toOrderingDraft(vendor))
  const conflicts = useVendorConflict(vendor.id)
  const [invalid, setInvalid] = useState<VendorOrderingField | null>(null)
  const [cutoffUnread, setCutoffUnread] = useState(false)

  const changes = () => diffVendorFields(toOrderingPayload(draft), toOrderingPayload(base))

  const save = async () => {
    conflicts.clear()
    const wrong = cutoffUnread ? 'cutoff' : invalidOrderingField(draft)
    setInvalid(wrong)
    if (wrong) return false
    const { data, expected } = changes()
    try {
      const saved = await updateVendor.mutateAsync({ id: vendor.id, data: { ...data, expected } })
      reset(toOrderingDraft(saved as Vendor))
      toast.success(t('vendors.detail.ordering.saved'))
      return true
    } catch (error: unknown) {
      if (await conflicts.handle(error, (current) => rebase(toOrderingDraft(current)))) return false
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.ordering.saveFailed')))
      return false
    }
  }

  // A half-typed cut-off or a lead time that is no number compares like an empty one, but is unsaved input.
  const unreadable = cutoffUnread || Number.isNaN(toOrderingPayload(draft).deliveryLeadDays)
  const dirty = canEdit && (unreadable || !changes().isEmpty)
  const title = t('vendors.detail.ordering.title')
  const submit = useVendorSaveEntry('ordering', { label: title, dirty, save })
  const formRef = useVendorUnsaved({ title, dirty, save })

  const change = (field: 'leadDays' | 'cutoff' | 'portalUrl' | 'addresses', value: string) => {
    setInvalid(null)
    setField(field, value)
  }

  const errorProps = (field: VendorOrderingField) => ({
    'aria-invalid': invalid === field ? true : undefined,
    'aria-describedby': invalid === field ? `vendor-ordering-${field}-error` : undefined,
  })
  const errorText = (field: VendorOrderingField) =>
    invalid === field && (
      <p id={`vendor-ordering-${field}-error`} role='alert' className='text-sm text-destructive'>
        {t(`vendors.detail.ordering.errors.${field}`)}
      </p>
    )

  const conflictValue = (current: Vendor, key: keyof VendorOrderingPayload) =>
    key === 'extraAddresses'
      ? (current.extra_addresses ?? []).map(addressText).join('; ')
      : toOrderingDraft(current)[FIELD_BY_PAYLOAD_KEY[key]]

  const storedUrl = vendor.order_portal_url ?? ''

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-1'>
            <CardTitle className='text-base font-semibold'>{t('vendors.detail.ordering.title')}</CardTitle>
            <InfoHint label={t('vendors.detail.ordering.hintLabel')}>{t('vendors.detail.ordering.suggestionRule')}</InfoHint>
          </div>
          <VendorUnsavedBadge dirty={dirty} />
        </div>
      </CardHeader>
      <CardContent>
        <form
          ref={formRef}
          onSubmit={submit}
          className='grid gap-4'
          data-testid='vendor-ordering-form'
        >
          <div className='grid gap-4'>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-lead-days'>{t('vendors.detail.ordering.leadDays')}</Label>
              <Input
                id='vendor-lead-days'
                inputMode='numeric'
                className='max-sm:min-h-11'
                readOnly={!canEdit}
                value={draft.leadDays}
                onChange={(event) => change('leadDays', event.target.value)}
                {...errorProps('leadDays')}
              />
              {errorText('leadDays')}
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-cutoff'>{t('vendors.detail.ordering.cutoff')}</Label>
              <TimeField
                id='vendor-cutoff'
                value={draft.cutoff}
                disabled={!canEdit}
                onChange={(time) => change('cutoff', time)}
                onInvalidChange={setCutoffUnread}
                aria-describedby={errorProps('cutoff')['aria-describedby']}
              />
              {errorText('cutoff')}
            </div>
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='vendor-portal-url'>{t('vendors.detail.ordering.portalUrl')}</Label>
            <Input
              id='vendor-portal-url'
              inputMode='url'
              className='max-sm:min-h-11'
              readOnly={!canEdit}
              value={draft.portalUrl}
              placeholder='https://'
              maxLength={500}
              onChange={(event) => change('portalUrl', event.target.value)}
              {...errorProps('portalUrl')}
            />
            {errorText('portalUrl')}
            {storedUrl && isPortalUrl(storedUrl) && (
              <a
                href={storedUrl}
                target='_blank'
                rel='noopener noreferrer'
                className='inline-flex min-h-11 items-center gap-1 justify-self-start text-sm text-primary underline underline-offset-4'
              >
                <ExternalLink className='h-4 w-4' />
                {t('vendors.detail.ordering.openPortal')}
              </a>
            )}
          </div>
          <VendorExtraAddresses
            rows={parseAddressRows(draft.addresses)}
            canEdit={canEdit}
            onChange={(rows) => change('addresses', JSON.stringify(rows))}
          />
          {conflicts.conflict && (
            <VendorConflictNotice
              actor={conflicts.conflict.actor}
              loadFailed={!conflicts.conflict.current}
              values={conflicts.conflict.fields.map((field) => {
                const key = field as keyof VendorOrderingPayload
                return {
                  label: t(`vendors.detail.ordering.${FIELD_BY_PAYLOAD_KEY[key]}`),
                  value: conflicts.conflict?.current && conflictValue(conflicts.conflict.current, key),
                }
              })}
              hint={t('vendors.detail.conflict.resaveHint')}
            />
          )}
          {/* Enter saves: the visible button is in the shared save bar. */}
          {canEdit && <input type='submit' hidden />}
        </form>
      </CardContent>
    </Card>
  )
}
