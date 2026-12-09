import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { parsePaymentTerms, type PaymentTermsDraft } from './vendor-payment-terms'

function toDraft(vendor: Vendor): PaymentTermsDraft {
  return {
    netDays: vendor.payment_term_days?.toString() ?? '',
    skontoDays: vendor.skonto_days?.toString() ?? '',
    skontoPercent: vendor.skonto_percent == null ? '' : String(Number(vendor.skonto_percent)),
  }
}

/** Payment term and Skonto of a vendor (AUT-1537). They drive the due date and Skonto deadline of its bills. */
export function VendorPaymentTermsCard({ vendor }: { vendor: Vendor }) {
  const { t } = useTranslation('finance')
  const updateVendor = useUpdateVendor()
  const [draft, setDraft] = useState(() => toDraft(vendor))
  const [invalid, setInvalid] = useState(false)

  const setField = (field: keyof PaymentTermsDraft, value: string) => {
    setInvalid(false)
    setDraft((previous) => ({ ...previous, [field]: value }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const payload = parsePaymentTerms(draft)
    if (!payload) {
      setInvalid(true)
      return
    }
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: payload })
      toast.success(t('vendors.detail.paymentTerms.saved'))
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.paymentTerms.saveFailed')))
    }
  }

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
              inputMode='numeric'
              className='max-sm:min-h-11'
              value={draft.netDays}
              placeholder={t('vendors.detail.paymentTerms.netDaysHint')}
              onChange={(event) => setField('netDays', event.target.value)}
            />
          </div>
          <div className='grid grid-cols-2 gap-4'>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-skonto-days'>{t('vendors.detail.paymentTerms.skontoDays')}</Label>
              <Input
                id='vendor-skonto-days'
                inputMode='numeric'
                className='max-sm:min-h-11'
                value={draft.skontoDays}
                onChange={(event) => setField('skontoDays', event.target.value)}
              />
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='vendor-skonto-percent'>{t('vendors.detail.paymentTerms.skontoPercent')}</Label>
              <Input
                id='vendor-skonto-percent'
                inputMode='decimal'
                className='max-sm:min-h-11'
                value={draft.skontoPercent}
                onChange={(event) => setField('skontoPercent', event.target.value)}
              />
            </div>
          </div>
          {invalid && (
            <p role='alert' className='text-sm text-destructive'>
              {t('vendors.detail.paymentTerms.invalidSkonto')}
            </p>
          )}
          <Button type='submit' className='max-sm:min-h-11' disabled={updateVendor.isPending}>
            {t('vendors.detail.paymentTerms.save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
