import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { EstimateCustomerPicker } from '@/components/workshop/EstimateCustomerPicker'
import { NewEstimateVehicleSelect } from '@/components/workshop/NewEstimateVehicleSelect'
import type { useNewEstimateForm } from '@/components/workshop/use-new-estimate-form'

/** Customer and vehicle of a new or copied Kostenvoranschlag. */
export function EstimateTargetFields({ form }: { form: ReturnType<typeof useNewEstimateForm> }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <div className="space-y-1.5">
        <Label>{t('estimateQuote.customer')}</Label>
        <EstimateCustomerPicker
          customerId={form.customerId}
          customerName={form.customerName}
          emptyLabel={t('estimateQuote.customerPick')}
          onChange={form.pickCustomer}
        />
      </div>
      <NewEstimateVehicleSelect
        customerId={form.customerId}
        vehicles={form.vehicles}
        value={form.vehicleId}
        onChange={form.pickVehicle}
      />
    </>
  )
}
