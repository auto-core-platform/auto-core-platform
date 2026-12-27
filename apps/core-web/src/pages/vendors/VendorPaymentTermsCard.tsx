import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { formatNumber } from '@/lib/format'
import { Label } from '@/components/ui/label'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { parsePaymentTerms, paymentTermsChanged, type PaymentTermsDraft, type PaymentTermsField, type PaymentTermsError } from './vendor-payment-terms'
import { useVendorSaveEntry } from './vendor-save-bar-context'

function toDraft(vendor: Vendor): PaymentTermsDraft {
  return {
    netDays: vendor.payment_term_days?.toString() ?? '',
    skontoDays: vendor.skonto_days?.toString() ?? '',
    skontoPercent: vendor.skonto_percent == null ? '' : formatNumber(vendor.skonto_percent, { maximumFractionDigits: 2, useGrouping: false }),
  }
}

/** Payment term and Skonto of a vendor (AUT-1537). They drive the due date and Skonto deadline of its bills. */
export function VendorPaymentTermsCard({ vendor, canEdit }: { vendor: Vendor; canEdit: boolean }) {
  const { t } = useTranslation('finance')
  const updateVendor = useUpdateVendor()
  const [draft, setDraft] = useState(() => toDraft(vendor))
  const [invalid, setInvalid] = useState<{ field: PaymentTermsField; error: PaymentTermsError } | null>(null)

  const setField = (field: keyof PaymentTermsDraft, value: string) => {
    setInvalid(null)
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  const fieldError = (field: PaymentTermsField) =>
    invalid?.field === field && (
      <p role='alert' className='text-sm text-destructive'>
        {t(`vendors.detail.paymentTerms.errors.${invalid.error}`)}
      </p>
    )

  const save = async () => {
    const parsed = parsePaymentTerms(draft)
    if (!parsed.ok) {
      setInvalid({ field: parsed.field, error: parsed.error })
      return
    }
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: parsed.value })
      toast.success(t('vendors.detail.paymentTerms.saved'))
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.paymentTerms.saveFailed')))
    }
  }

  const submit = useVendorSaveEntry('paymentTerms', {
    label: t('vendors.detail.paymentTerms.title'),
    dirty: canEdit && paymentTermsChanged(draft, toDraft(vendor)),
    save,
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('vendors.detail.paymentTerms.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className='grid gap-4' data-testid='vendor-payment-terms-form'>
          <div className='grid gap-2'>
            <Label htmlFor='vendor-net-days'>{t('vendors.detail.paymentTerms.netDays')}</Label>
            <Input
              id='vendor-net-days'
              aria-invalid={invalid?.field === 'netDays' ? true : undefined}
              inputMode='numeric'
              className='max-sm:min-h-11'
                readOnly={!canEdit}
              value={draft.netDays}
              placeholder={t('vendors.detail.paymentTerms.netDaysHint')}
              onChange={(event) => setField('netDays', event.target.value)}
            />
              {fieldError('netDays')}
          </div>
          <div className='grid grid-cols-2 gap-4'>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-skonto-days'>{t('vendors.detail.paymentTerms.skontoDays')}</Label>
              <Input
                id='vendor-skonto-days'
              aria-invalid={invalid?.field === 'skontoDays' ? true : undefined}
                inputMode='numeric'
                className='max-sm:min-h-11'
                readOnly={!canEdit}
                value={draft.skontoDays}
                onChange={(event) => setField('skontoDays', event.target.value)}
              />
              {fieldError('skontoDays')}
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-skonto-percent'>{t('vendors.detail.paymentTerms.skontoPercent')}</Label>
              <Input
                id='vendor-skonto-percent'
              aria-invalid={invalid?.field === 'skontoPercent' ? true : undefined}
                inputMode='decimal'
                className='max-sm:min-h-11'
                readOnly={!canEdit}
                value={draft.skontoPercent}
                onChange={(event) => setField('skontoPercent', event.target.value)}
              />
              {fieldError('skontoPercent')}
            </div>
          </div>
          {/* Enter saves: the visible button is in the shared save bar. */}
          {canEdit && <input type='submit' hidden />}
        </form>
      </CardContent>
    </Card>
  )
}
