import { useTranslation } from 'react-i18next'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import type { LoanerReturnTarget } from './loaner-return-summary'
import { LoanerDamageSection } from './LoanerDamageSection'
import { LoanerFuelField } from './LoanerFuelField'
import { LoanerDamageField, LoanerNumberField } from './LoanerProtocolFields'
import { LoanerReturnBillingFields } from './LoanerReturnBillingFields'
import { LoanerReturnCostSection } from './LoanerReturnCostSection'
import { LoanerReturnJumpConfirm } from './LoanerReturnJumpConfirm'
import type { useLoanerReturnForm } from './use-loaner-return-form'

type Props = {
  form: ReturnType<typeof useLoanerReturnForm>
  booking: LoanerReturnTarget | null
  preview: LoanerReturnCostPreview | undefined
  previewFailed: boolean
}

/** Input fields of the return dialog: odometer, fuel, cost proposal, damage. */
export function LoanerReturnFormFields({ form, booking, preview, previewFailed }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <LoanerNumberField
        id='return-odometer'
        label={t('loaner.odometer')}
        value={form.odometer}
        error={form.errors.odometer}
        errorText={form.serverOdometerError ?? undefined}
        onChange={form.setOdometer}
      />
      <LoanerReturnJumpConfirm state={form.jump} />
      <LoanerFuelField id='return-fuel' value={form.fuel} error={form.errors.fuel} onChange={form.setFuel} />
      {preview && form.costForm ? (
        <LoanerReturnCostSection
          preview={preview}
          fuelIn={form.fuel}
          form={form.costForm}
          billing={form.billing}
          amountError={form.serverAmountError ?? undefined}
          onChange={form.setCostForm}
        />
      ) : null}
      {preview && form.costForm ? (
        <LoanerReturnBillingFields
          preview={preview}
          costForm={form.costForm}
          value={form.billing}
          onChange={form.setBilling}
        />
      ) : null}
      {previewFailed ? <p className='text-sm text-destructive'>{t('loaner.cost.previewFailed')}</p> : null}
      <LoanerDamageSection
        vehicleId={booking?.loanerVehicleId}
        drafts={form.damageDrafts}
        onDraftsChange={form.setDamageDrafts}
        newTitleKey='loaner.damage.newAtReturn'
      />
      <LoanerDamageField value={form.damageNotes} onChange={form.setDamageNotes} />
    </>
  )
}
