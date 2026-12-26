import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import type { VehicleSaleContractValues } from './vehicle-sale-contract-form'
import type { VehicleSaleForm } from './useVehicleSaleForm'

const TEXTAREA_CLASS =
  `min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${mobileFieldTextClass}`

type TextKey = {
  [K in keyof VehicleSaleContractValues]: VehicleSaleContractValues[K] extends string ? K : never
}[keyof VehicleSaleContractValues]

function TextField({
  form,
  locked,
  field,
  maxLength,
  multiline = false,
}: {
  form: VehicleSaleForm
  locked: boolean
  field: TextKey
  maxLength: number
  multiline?: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const label = t(`sale.contract.${field}`)
  const Field = multiline ? Textarea : Input
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Field
        aria-label={label}
        maxLength={maxLength}
        disabled={locked}
        className={multiline ? TEXTAREA_CLASS : 'max-sm:min-h-11'}
        value={form.contract[field]}
        onChange={(event: { target: { value: string } }) => form.changeContract({ [field]: event.target.value })}
      />
    </label>
  )
}

function CheckField({
  checked,
  locked,
  label,
  onChange,
}: {
  checked: boolean
  locked: boolean
  label: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} disabled={locked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

/** What the Kaufvertrag states beyond price, dates and warranty. */
export function VehicleSaleContractSection({ form, locked }: { form: VehicleSaleForm; locked: boolean }) {
  const { t } = useTranslation('vehicleStock')
  const common = { form, locked }
  return (
    <section aria-labelledby="sale-contract-title" className="space-y-3 rounded-lg border p-4">
      <h2 id="sale-contract-title" className="font-medium">{t('sale.contract.title')}</h2>
      <TextField {...common} field="knownDefects" maxLength={2000} multiline />
      {form.shorteningNegotiated ? <TextField {...common} field="shorteningReason" maxLength={500} /> : null}
      {form.warrantyExcludable ? (
        <CheckField
          locked={locked}
          label={t('sale.contract.warrantyExcluded')}
          checked={form.contract.warrantyExcluded}
          onChange={(warrantyExcluded) => form.changeContract({ warrantyExcluded })}
        />
      ) : null}
      <div className="flex items-center gap-1.5">
        <CheckField
          locked={locked}
          label={t('sale.contract.euNoticeShown')}
          checked={form.contract.euNoticeShown}
          onChange={(euNoticeShown) => form.changeContract({ euNoticeShown })}
        />
        <InfoHint label={t('sale.contract.euNoticeHintAria')}>{t('sale.contract.euNoticeHint')}</InfoHint>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('sale.contract.previousOwners')}</span>
        <Input
          aria-label={t('sale.contract.previousOwners')}
          inputMode="numeric"
          maxLength={2}
          disabled={locked}
          className="max-sm:min-h-11"
          value={form.contract.previousOwners}
          onChange={(event) => form.changeContract({ previousOwners: event.target.value.replace(/\D/g, '') })}
        />
      </label>
      <TextField {...common} field="handoverItems" maxLength={500} />
      <TextField {...common} field="paymentMethod" maxLength={200} />
      <TextField {...common} field="paymentTerms" maxLength={500} />
      <TextField {...common} field="oralPromises" maxLength={2000} multiline />
    </section>
  )
}
