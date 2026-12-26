import { useTranslation } from 'react-i18next'
import { useVendors } from '@/api/vendors'
import type { ArrivalCandidate, ArrivalOrigin } from '@/api/vehicle-arrival'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ArrivalDamageFields } from './ArrivalDamageFields'
import { KEY_COUNT_MAX, MILEAGE_MAX, parseWholeNumber, type ArrivalForm } from './arrival-form'
import { cn } from '@/lib/utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'

type Props = {
  vehicle: ArrivalCandidate
  form: ArrivalForm
  onChange: (update: (form: ArrivalForm) => ArrivalForm) => void
}

function CarrierSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const { data } = useVendors()
  return (
    <div className="space-y-2">
      <Label htmlFor="arrival-carrier">{t('arrival.carrier')}</Label>
      <select id="arrival-carrier" className={cn(mobileNativeSelectClass, 'min-h-11')} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t('arrival.noCarrier')}</option>
        {data?.data?.map((vendor) => (
          <option key={vendor.id} value={vendor.id}>
            {vendor.name}
          </option>
        ))}
      </select>
    </div>
  )
}

function MissingEquipment({ vehicle, form, onChange }: Props) {
  const { t, i18n } = useTranslation('vehicleStock')
  const german = i18n.language.startsWith('de')
  const options = [...new Set(vehicle.ordered_options.map((option) => (german ? option.label_de : option.label_en)))]
  const toggle = (label: string, checked: boolean) =>
    onChange((current) => ({
      ...current,
      missing: checked ? [...current.missing, label] : current.missing.filter((entry) => entry !== label),
    }))
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 font-medium">{t('arrival.missing')}</legend>
      {options.length === 0 && <p className="text-sm text-muted-foreground">{t('arrival.noOptions')}</p>}
      {options.map((label, index) => (
        <div key={label} className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-primary"
            id={`arrival-missing-${index}`}
            checked={form.missing.includes(label)}
            onChange={(event) => toggle(label, event.target.checked)}
          />
          <Label htmlFor={`arrival-missing-${index}`} className="flex-1 py-2">
            {label}
          </Label>
        </div>
      ))}
      <Label htmlFor="arrival-other-missing">{t('arrival.otherMissing')}</Label>
      <Input
        id="arrival-other-missing"
        className="min-h-11"
        maxLength={200}
        value={form.otherMissing}
        onChange={(event) => onChange((current) => ({ ...current, otherMissing: event.target.value }))}
      />
    </fieldset>
  )
}

function NumberField({ id, label, value, max, onChange }: { id: string; label: string; value: string; max: number; onChange: (value: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const invalid = parseWholeNumber(value, max) === null
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        className="min-h-11"
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {t('arrival.numberInvalid', { max })}
        </p>
      )}
    </div>
  )
}

export function ArrivalFindingFields({ vehicle, form, onChange }: Props) {
  const { t } = useTranslation('vehicleStock')
  const set = <K extends keyof ArrivalForm>(key: K, value: ArrivalForm[K]) =>
    onChange((current) => ({ ...current, [key]: value }))
  return (
    <div className="space-y-4">
      {form.origin !== 'TRADE_IN' && (
        <div className="space-y-2">
          <Label htmlFor="arrival-origin">{t('arrival.origin')}</Label>
          <select
            id="arrival-origin"
            className={cn(mobileNativeSelectClass, 'min-h-11')}
            value={form.origin}
            onChange={(event) => set('origin', event.target.value as ArrivalOrigin)}
          >
            <option value="DELIVERY">{t('arrival.origins.DELIVERY')}</option>
            <option value="TRANSFER">{t('arrival.origins.TRANSFER')}</option>
          </select>
        </div>
      )}
      {form.origin === 'DELIVERY' && <CarrierSelect value={form.carrierId} onChange={(value) => set('carrierId', value)} />}
      <div className="grid grid-cols-2 gap-3">
        <NumberField id="arrival-mileage" label={t('arrival.mileage')} value={form.mileage} max={MILEAGE_MAX} onChange={(value) => set('mileage', value)} />
        <NumberField id="arrival-keys" label={t('arrival.keys')} value={form.keyCount} max={KEY_COUNT_MAX} onChange={(value) => set('keyCount', value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="arrival-papers">{t('arrival.papers')}</Label>
        <select
          id="arrival-papers"
          className={cn(mobileNativeSelectClass, 'min-h-11')}
          value={form.papers}
          onChange={(event) => set('papers', event.target.value as ArrivalForm['papers'])}
        >
          <option value="">{t('arrival.notChecked')}</option>
          <option value="yes">{t('arrival.yes')}</option>
          <option value="no">{t('arrival.no')}</option>
        </select>
      </div>
      <ArrivalDamageFields
        damages={form.damages}
        onChange={(update) => onChange((current) => ({ ...current, damages: update(current.damages) }))}
      />
      <MissingEquipment vehicle={vehicle} form={form} onChange={onChange} />
      <div className="space-y-2">
        <Label htmlFor="arrival-driver">{t('arrival.driver')}</Label>
        <Input
          id="arrival-driver"
          className="min-h-11"
          maxLength={120}
          value={form.driverName}
          onChange={(event) => set('driverName', event.target.value)}
        />
      </div>
    </div>
  )
}
