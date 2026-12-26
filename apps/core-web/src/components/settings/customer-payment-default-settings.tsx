import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { CustomerPaymentMode } from '@/api/types'
import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-4520: how a new customer pays; existing customers keep their own setting. */
export function CustomerPaymentDefaultSettings() {
  const { t } = useTranslation(['settings', 'customers'])
  const { data: settings } = useFinanceSettings()
  const update = useUpdateFinanceSettings()

  const save = async (next: CustomerPaymentMode) => {
    try {
      await update.mutateAsync({ default_customer_payment_mode: next })
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }

  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="customer-payment-default-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.customerPayment.title')} />
        <InfoHint label={t('finance.customerPayment.title')}>{t('finance.customerPayment.info')}</InfoHint>
      </div>
      <div className="max-w-xs space-y-1">
        <Label htmlFor="default-customer-payment-mode">{t('finance.customerPayment.label')}</Label>
        <Select
          value={settings?.default_customer_payment_mode ?? ''}
          disabled={update.isPending || !settings}
          onValueChange={(next) => void save(next as CustomerPaymentMode)}
        >
          <SelectTrigger id="default-customer-payment-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="IMMEDIATE">{t('customers:dialog.paymentTerms.mode.IMMEDIATE')}</SelectItem>
            <SelectItem value="ON_ACCOUNT">{t('customers:dialog.paymentTerms.mode.ON_ACCOUNT')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
