import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/status/StatusBadge'
import { GewaehrleistungFristen } from '@/components/vehicles/GewaehrleistungFristen'
import { usePatchVehicleStock, type VehicleSale, type VehicleStockDetail } from '@/api/vehicle-stock'
import { toast } from 'sonner'
import { gewaehrleistungStatusBadge, negotiatedShorteningBlockReason } from '@/lib/vehicle-sale-warranty'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import type { VehicleSaleForm } from './useVehicleSaleForm'
import { Textarea } from '@/components/ui/textarea'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { VehicleSaleWarrantyCorrection } from './VehicleSaleWarrantyCorrection'

const TEXTAREA_CLASS =
  `min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${mobileFieldTextClass}`

/** Consumer classification and the negotiated shortening, with why the shortening is blocked or was refused. */
function ShorteningFields({
  form,
  locked,
  blockReason,
  canCheckWithoutRegistration,
  saveError,
  message,
  clearSaveError,
}: {
  form: VehicleSaleForm
  locked: boolean
  blockReason: string | null
  canCheckWithoutRegistration: boolean
  saveError: string | null
  message: string | null
  clearSaveError: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.buyerIsConsumer}
          disabled={locked}
          onChange={(event) => form.changeBuyerIsConsumer(event.target.checked)}
        />
        {t('sale.warranty.consumerBuyer')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.shorteningNegotiated}
          disabled={
            locked ||
            !form.buyerIsConsumer ||
            (blockReason !== null && !canCheckWithoutRegistration && !form.shorteningNegotiated)
          }
          aria-invalid={saveError !== null || (form.shorteningNegotiated && blockReason !== null)}
          aria-describedby={message ? 'shortening-block-reason' : undefined}
          onChange={(event) => {
            clearSaveError()
            form.setShorteningNegotiated(event.target.checked)
          }}
        />
        {t('sale.warranty.shorteningNegotiated')}
      </label>
      {message ? (
        <p
          id="shortening-block-reason"
          role={saveError ? 'alert' : undefined}
          className={
            saveError || form.shorteningNegotiated
              ? 'text-xs text-destructive'
              : 'text-xs text-muted-foreground'
          }
        >
          {message}
        </p>
      ) : null}
    </>
  )
}

/** Inline entry of the missing first registration date, saved on the vehicle. */
function FirstRegistrationField({
  vehicleId,
  locked,
  onSaved,
}: {
  vehicleId: string
  locked: boolean
  onSaved: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const patch = usePatchVehicleStock(vehicleId)
  const save = async (value: string) => {
    if (!value) return
    try {
      await patch.mutateAsync({ first_registration_date: value })
      onSaved()
    } catch {
      toast.error(t('sale.warranty.firstRegistrationSaveError'))
    }
  }
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{t('sale.warranty.firstRegistrationLabel')}</span>
      <DateField
        aria-label={t('sale.warranty.firstRegistrationLabel')}
        disabled={locked || patch.isPending}
        value=""
        onChange={(iso) => void save(iso)}
      />
    </label>
  )
}

/** Required before the invoice (AUT-3582): without it no period starts and there is no Kaufvertrag. */
function ContractDateField({ form, locked }: { form: VehicleSaleForm; locked: boolean }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <label className="block space-y-1 text-sm">
      <span className={`text-muted-foreground ${locked ? '' : REQUIRED_LABEL_CLASS}`}>{t('sale.contractDate')}</span>
      <DateField
        aria-label={t('sale.contractDate')}
        required={!locked}
        disabled={locked}
        value={form.contractDate}
        onChange={form.setContractDate}
      />
    </label>
  )
}

/** The optional Garantie the dealer gives on top of the statutory Gewährleistung. */
function GarantieFields({ form, locked }: { form: VehicleSaleForm; locked: boolean }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">{t('sale.warranty.optionalTitle')}</h3>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('sale.warranty.months')}</span>
        <Input
          aria-label={t('sale.warranty.monthsAria')}
          type="number"
          min={1}
          max={120}
          step={1}
          disabled={locked}
          aria-invalid={!form.garantie.valid}
          aria-describedby={form.garantie.valid ? undefined : 'garantie-months-error'}
          value={form.garantieMonthsInput}
          onChange={(event) => form.changeGarantieMonths(event.target.value)}
        />
      </label>
      {form.garantie.valid ? null : (
        <p id="garantie-months-error" role="alert" className="text-xs text-destructive">{t('sale.warranty.monthsError')}</p>
      )}
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('sale.warranty.terms')}</span>
        <Textarea
          aria-label={t('sale.warranty.terms')}
          maxLength={2000}
          disabled={locked || form.garantie.value === null}
          className={TEXTAREA_CLASS}
          value={form.garantieTerms}
          onChange={(event) => form.setGarantieTerms(event.target.value)}
        />
      </label>
    </div>
  )
}

export function VehicleSaleWarrantySection({
  form,
  sale,
  vehicle,
  locked,
  shorteningSaveError,
  clearShorteningSaveError,
  onFirstRegistrationSaved,
  onCorrected,
}: {
  onCorrected: () => void
  form: VehicleSaleForm
  sale: VehicleSale | undefined
  vehicle: VehicleStockDetail | undefined
  locked: boolean
  shorteningSaveError: string | null
  clearShorteningSaveError: () => void
  onFirstRegistrationSaved: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const shorteningBlockReason = negotiatedShorteningBlockReason({
    buyerIsConsumer: form.buyerIsConsumer,
    firstRegistrationDate: vehicle?.first_registration_date ?? null,
    handoverDate: form.handoverDate,
  })
  const registrationMissing = vehicle !== undefined && !vehicle.first_registration_date
  const warrantyBadge = sale?.gewaehrleistung_status
    ? gewaehrleistungStatusBadge(sale.gewaehrleistung_status)
    : null

  return (
    <section aria-labelledby="gewaehrleistung-form-title" className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h2 id="gewaehrleistung-form-title" className="font-medium">{t('sale.gewaehrleistung')}</h2>
          <InfoHint label={t('sale.warranty.repairsNoteAria')}>
              {t('sale.warranty.repairsNote')}
            </InfoHint>
        </div>
        {warrantyBadge ? <StatusBadge status={warrantyBadge.status} label={warrantyBadge.label} /> : null}
      </div>
      {sale?.gewaehrleistung_ends_on ? <GewaehrleistungFristen sale={sale} /> : null}
      <VehicleSaleWarrantyCorrection sale={sale} onCorrected={onCorrected} />
      <ContractDateField form={form} locked={locked} />
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('sale.handoverDate')}</span>
        <DateField
          aria-label={t('sale.handoverDate')}
          disabled={locked}
          value={form.handoverDate}
          onChange={form.setHandoverDate}
        />
      </label>
      <ShorteningFields
        form={form}
        locked={locked}
        blockReason={shorteningBlockReason}
        canCheckWithoutRegistration={registrationMissing}
        saveError={shorteningSaveError}
        message={shorteningSaveError ?? (form.shorteningNegotiated || !registrationMissing ? shorteningBlockReason : null)}
        clearSaveError={clearShorteningSaveError}
      />
      {form.shorteningNegotiated && form.buyerIsConsumer && registrationMissing && vehicle ? (
        <FirstRegistrationField
          vehicleId={vehicle.id}
          locked={locked}
          onSaved={onFirstRegistrationSaved}
        />
      ) : null}
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('sale.warranty.note')}</span>
        <Textarea
          aria-label={t('sale.warranty.note')}
          disabled={locked}
          className={TEXTAREA_CLASS}
          value={form.warrantyNote}
          onChange={(event) => form.setWarrantyNote(event.target.value)}
        />
      </label>
      <GarantieFields form={form} locked={locked} />
    </section>
  )
}
