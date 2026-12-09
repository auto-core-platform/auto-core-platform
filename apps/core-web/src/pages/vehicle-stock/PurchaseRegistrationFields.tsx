import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import type { CreateVehiclePurchaseInput, VehiclePurchase } from '@/api/vehicle-stock'

/** Registration certificate (Zulassungsschein) data captured at intake; it travels to the vehicle on receipt. */
export type PurchaseRegistrationForm = {
  first_registration_date: string
  fuel_type: string
  power_kw: string
  registration_certificate_no: string
  key_number: string
}

export const emptyRegistration: PurchaseRegistrationForm = {
  first_registration_date: '',
  fuel_type: '',
  power_kw: '',
  registration_certificate_no: '',
  key_number: '',
}

export function registrationFromExisting(existing: VehiclePurchase): PurchaseRegistrationForm {
  return {
    first_registration_date: existing.first_registration_date?.slice(0, 10) ?? '',
    fuel_type: existing.fuel_type ?? '',
    power_kw: existing.power_kw != null ? String(existing.power_kw) : '',
    registration_certificate_no: existing.registration_certificate_no ?? '',
    key_number: existing.key_number ?? '',
  }
}

export function registrationToPayload(
  form: PurchaseRegistrationForm,
): Pick<
  CreateVehiclePurchaseInput,
  'first_registration_date' | 'fuel_type' | 'power_kw' | 'registration_certificate_no' | 'key_number'
> {
  return {
    first_registration_date: form.first_registration_date || undefined,
    fuel_type: form.fuel_type || undefined,
    power_kw: form.power_kw ? Number(form.power_kw) : undefined,
    registration_certificate_no: form.registration_certificate_no.trim() || undefined,
    key_number: form.key_number.trim() || undefined,
  }
}

function PurchaseFuelOptions() {
  const { t } = useTranslation('vehicleStock')
  // Values are the labels the listing export maps to its fuel codes.
  return (
    <>
      <option value="Benzin">{t('purchase.registration.fuelTypes.petrol')}</option>
      <option value="Diesel">{t('purchase.registration.fuelTypes.diesel')}</option>
      <option value="Elektro">{t('purchase.registration.fuelTypes.electric')}</option>
      <option value="Hybrid">{t('purchase.registration.fuelTypes.hybrid')}</option>
      <option value="Wasserstoff">{t('purchase.registration.fuelTypes.hydrogen')}</option>
      <option value="Autogas">{t('purchase.registration.fuelTypes.lpg')}</option>
    </>
  )
}

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base max-sm:min-h-11 md:text-sm'

export function PurchaseRegistrationFields({
  form,
  disabled,
  onChange,
}: {
  form: PurchaseRegistrationForm
  disabled: boolean
  onChange: (patch: Partial<PurchaseRegistrationForm>) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <fieldset className="grid gap-4 md:col-span-2 md:grid-cols-2" aria-labelledby="purchase-registration-heading">
      <legend id="purchase-registration-heading" className="mb-2 text-sm font-medium">
        {t('purchase.registration.title')}
      </legend>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.registration.firstRegistration')}</span>
        <Input
          disabled={disabled}
          type="date"
          className="max-sm:min-h-11"
          value={form.first_registration_date}
          onChange={(event) => onChange({ first_registration_date: event.target.value })}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.registration.fuel')}</span>
        <select
          className={SELECT_CLASS}
          disabled={disabled}
          value={form.fuel_type}
          onChange={(event) => onChange({ fuel_type: event.target.value })}
        >
          <option value="">{t('purchase.registration.fuelPlaceholder')}</option>
          <PurchaseFuelOptions />
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.registration.powerKw')}</span>
        <Input
          disabled={disabled}
          type="number"
          min={1}
          className="max-sm:min-h-11"
          value={form.power_kw}
          onChange={(event) => onChange({ power_kw: event.target.value })}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.registration.certificateNo')}</span>
        <Input
          disabled={disabled}
          className="max-sm:min-h-11"
          value={form.registration_certificate_no}
          onChange={(event) => onChange({ registration_certificate_no: event.target.value })}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.registration.keyNumber')}</span>
        <Input
          disabled={disabled}
          className="max-sm:min-h-11"
          value={form.key_number}
          onChange={(event) => onChange({ key_number: event.target.value })}
        />
      </label>
    </fieldset>
  )
}
