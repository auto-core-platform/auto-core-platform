import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import type { StorageLocation } from '@/api/locations'
import type { TyreSet } from '@/api/tyre-storage'
import type { Customer } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatOdometer, orderOdometerText, parseOdometer } from './odometer-input'
import { WorkshopOrderPicker } from '@/components/workshop/WorkshopOrderPicker'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { cn } from '@/lib/utils'
import { NoRackHint } from './NoRackHint'
import { RimTypeChoice } from './RimTypeChoice'
import { StorageFeeOption, useStorageFeeChoice } from './StorageFeeOption'
import { TyreBinField } from './TyreBinField'
import type { BinOccupancyGate } from './use-bin-occupancy-gate'
import { SameSeasonSets } from './SameSeasonSets'
import { seasonLabelKey, type EinlagernDraft, type EinlagernStep } from './tyre-einlagern-model'

type Season = components['schemas']['TyreSeason']
type VehicleOption = { id: string; make: string; model: string; plate?: string | null }
type Patch = (patch: Partial<EinlagernDraft>) => void

const SECTION_ID_PREFIX = 'einlagern-section-'
/** Step navigation inside the dialog, not a registry action. */
const NEXT_ACTION_ID = 'tyreSet.einlagern.next'
const stepActionId = (step: EinlagernStep) => `tyreSet.einlagern.step.${step}`
const SEASONS: readonly Season[] = ['WINTER', 'SUMMER', 'ALL_SEASON']
/** Phone: one step at a time. From md every section is visible and the stepper anchors to it. */
export function EinlagernSection({ id, active, children }: { id: EinlagernStep; active: boolean; children: React.ReactNode }) {
  return (
    <section id={`${SECTION_ID_PREFIX}${id}`} data-step={id} className={cn('min-w-0 space-y-4', !active && 'hidden md:block')}>
      {children}
    </section>
  )
}

export function EinlagernStepper({ steps, step, onStep }: { steps: readonly EinlagernStep[]; step: EinlagernStep; onStep: (step: EinlagernStep) => void }) {
  const { t } = useTranslation('inventory')
  return (
    <nav aria-label={t('tyreStorage.einlagern.stepsAria')} className="flex flex-wrap gap-2">
      {steps.map((id) => (
        <Button key={id} type="button" variant={step === id ? 'default' : 'outline'} className="min-h-11"
          aria-current={step === id ? 'step' : undefined} data-action-id={stepActionId(id)} onClick={() => onStep(id)}>
          {t(`tyreStorage.einlagern.steps.${id}`)}
        </Button>
      ))}
    </nav>
  )
}

export function NextStepButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation('inventory')
  return (
    <Button type="button" variant="outline" className="min-h-11 md:hidden" data-action-id={NEXT_ACTION_ID} onClick={onClick}>
      {t('tyreStorage.einlagern.next')}
    </Button>
  )
}

/** `error` is the concrete text at the field (null while fine); a field with an error text is a required one. */
function Field({ id, label, error, required = false, children }: { id: string; label: string; error?: string | null; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-2" data-invalid={error ? 'true' : undefined}>
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{label}</Label>
      {children}
      {error && <p id={`${id}-error`} className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

type SetSectionProps = {
  draft: EinlagernDraft
  update: Patch
  vehicles: VehicleOption[]
  showErrors: boolean
  presetCustomer: boolean
  sameSeasonSets: TyreSet[]
  onReuse: (set: TyreSet) => void
}

function CustomerField({ draft, update, error }: { draft: EinlagernDraft; update: Patch; error: string | null }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="space-y-2" data-invalid={error ? 'true' : undefined}>
      <Label id="einlagern-customer-label" className={REQUIRED_LABEL_CLASS}>{t('tyreStorage.einlagern.customer')}</Label>
      <CustomerSearch value={draft.customer} labelledBy="einlagern-customer-label" initialFocus
        onChange={(customer: Customer | null) => update({ customer, vehicleId: '' })} />
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

function vehicleOptionLabel(vehicle: VehicleOption): string {
  return [vehicle.make, vehicle.model, vehicle.plate].filter(Boolean).join(' · ')
}

function VehicleField({ value, vehicles, noVehicles, disabled, error, onChange }: {
  value: string
  vehicles: VehicleOption[]
  noVehicles: boolean
  disabled: boolean
  error: string | null
  onChange: (vehicleId: string) => void
}) {
  const { t } = useTranslation('inventory')
  const placeholder = t(noVehicles ? 'tyreStorage.einlagern.noVehicle' : 'tyreStorage.einlagern.vehiclePlaceholder')
  return (
    <Field id="einlagern-vehicle" label={t('tyreStorage.einlagern.vehicle')} error={error} required>
      <select id="einlagern-vehicle" className={`${mobileNativeSelectClass} min-h-11`} value={value} aria-invalid={Boolean(error)} aria-required="true"
        disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder}</option>
        {vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicleOptionLabel(vehicle)}</option>)}
      </select>
    </Field>
  )
}

/** Concrete error text per empty required field of step 1 (null while filled or while errors are not shown yet). */
function setFieldErrors(draft: EinlagernDraft, show: boolean, t: TFunction<'inventory'>) {
  const error = (missing: boolean, key: 'customer' | 'vehicle' | 'label' | 'season') => (show && missing ? t(`tyreStorage.einlagern.errors.${key}`) : null)
  return {
    customer: error(!draft.customer, 'customer'),
    vehicle: error(!draft.vehicleId, 'vehicle'),
    label: error(!draft.label.trim(), 'label'),
    season: error(!draft.season, 'season'),
  }
}

export function SetSectionFields({ draft, update, vehicles, showErrors, presetCustomer, sameSeasonSets, onReuse }: SetSectionProps) {
  const { t } = useTranslation('inventory')
  const missing = setFieldErrors(draft, showErrors, t)
  return (
    <>
      <CustomerField draft={draft} update={update} error={missing.customer} />
      <VehicleField value={draft.vehicleId} vehicles={vehicles} error={missing.vehicle}
        noVehicles={Boolean(draft.customer) && vehicles.length === 0}
        disabled={!draft.customer && !presetCustomer} onChange={(vehicleId) => update({ vehicleId, duplicateConfirmed: false })} />
      <Field id="einlagern-season" label={t('tyreStorage.einlagern.season')} error={missing.season} required>
        <select id="einlagern-season" className={`${mobileNativeSelectClass} min-h-11`} value={draft.season}
          aria-invalid={Boolean(missing.season)} aria-required="true" onChange={(event) => update({ season: event.target.value as Season | '', duplicateConfirmed: false })}>
          <option value="">{t('tyreStorage.einlagern.seasonPlaceholder')}</option>
          {SEASONS.map((season) => <option key={season} value={season}>{t(seasonLabelKey(season))}</option>)}
        </select>
      </Field>
      <SameSeasonSets sets={sameSeasonSets} confirmed={draft.duplicateConfirmed} showErrors={showErrors}
        onConfirm={(duplicateConfirmed) => update({ duplicateConfirmed })} onReuse={onReuse} />
      <Field id="einlagern-label" label={t('tyreStorage.einlagern.label')} error={missing.label} required>
        <Input id="einlagern-label" className="min-h-11" value={draft.label} aria-invalid={Boolean(missing.label)} aria-required="true" maxLength={120}
          onChange={(event) => update({ label: event.target.value, labelEdited: true })} />
      </Field>
      <Field id="einlagern-swap" label={t('tyreStorage.einlagern.plannedSwapOn')}>
        <DateField id="einlagern-swap" className="min-h-11" value={draft.plannedSwapOn}
          onChange={(plannedSwapOn) => update({ plannedSwapOn, plannedSwapEdited: true })} />
      </Field>
    </>
  )
}

function OdometerField({ draft, update }: { draft: EinlagernDraft; update: Patch }) {
  const { t } = useTranslation('inventory')
  const invalid = !parseOdometer(draft.odometer).valid
  const onBlur = () => {
    const { valid, value } = parseOdometer(draft.odometer)
    if (valid && value !== undefined) update({ odometer: formatOdometer(String(value)) })
  }
  return (
    <div className="space-y-2" data-invalid={invalid ? 'true' : undefined}>
      <Label htmlFor="einlagern-odometer">{t('tyreStorage.einlagern.odometer')}</Label>
      <Input id="einlagern-odometer" className="min-h-11" inputMode="numeric" enterKeyHint="done" value={draft.odometer}
        aria-invalid={invalid} aria-describedby={invalid ? 'einlagern-odometer-error' : undefined}
        onChange={(event) => update({ odometer: event.target.value, odometerEdited: true })} onBlur={onBlur} />
      {invalid && <p id="einlagern-odometer-error" role="alert" className="text-sm text-destructive">{t('tyreStorage.actionDialog.odometerInvalid')}</p>}
    </div>
  )
}

type StorageSectionProps = {
  draft: EinlagernDraft
  update: Patch
  hydrate: Patch
  locations: StorageLocation[]
  vehicleId?: string | null
  customerId?: string | null
  showErrors: boolean
  /** Value of a known set: preselected until another one is picked. */
  storedRimType?: TyreSet['rimType']
  /** Season the set was last billed for: the fee is offered while it differs from the current one. */
  feeOpen?: boolean
  bin: BinOccupancyGate
  /** Opened from a vehicle: its open order is preselected. */
  suggestOpenOrder?: boolean
}

function locationLabel(location: StorageLocation): string {
  return location.name && location.name !== location.code ? `${location.name} · ${location.code}` : location.code
}

export function StorageSectionFields({ draft, update, hydrate, locations, vehicleId, customerId, showErrors, feeOpen, bin, storedRimType, suggestOpenOrder }: StorageSectionProps) {
  const { t } = useTranslation('inventory')
  const { feeCents } = useStorageFeeChoice(true, draft.workshopOrderId, feeOpen, draft.billStorageFee)
  const noRack = showErrors && !draft.locationId ? t('tyreStorage.einlagern.errors.rack') : null
  return (
    <>
      <RimTypeChoice id="einlagern-rim" value={draft.rimType || storedRimType} onChange={(rimType) => update({ rimType })} />
      <Field id="einlagern-rack" label={t('tyreStorage.einlagern.rack')} error={noRack} required>
        <Select value={draft.locationId} onValueChange={(locationId) => update({ locationId })}>
          <SelectTrigger id="einlagern-rack" className="min-h-11" aria-invalid={Boolean(noRack)} aria-required="true">
            <SelectValue placeholder={t('tyreStorage.actionDialog.selectRack')} />
          </SelectTrigger>
          <SelectContent>
            {locations.map((location) => <SelectItem key={location.id} value={location.id}>{locationLabel(location)}</SelectItem>)}
          </SelectContent>
        </Select>
        <NoRackHint show={locations.length === 0} onRackCreated={(locationId) => update({ locationId })} />
      </Field>
      <TyreBinField id="einlagern-bin" label={t('tyreStorage.einlagern.bin')} value={draft.binLabel} gate={bin}
        showErrors={showErrors} onChange={(binLabel) => update({ binLabel })} />
      <Field id="einlagern-order" label={t('tyreStorage.einlagern.order')}>
        <WorkshopOrderPicker id="einlagern-order" ariaLabel={t('tyreStorage.einlagern.order')} vehicleId={vehicleId}
          customerId={customerId} value={draft.workshopOrderId} preselectToday={suggestOpenOrder ? 'open' : true}
          onChange={(workshopOrderId, order) => hydrate(draft.odometerEdited ? { workshopOrderId } : { workshopOrderId, odometer: orderOdometerText(order, false) })} />
      </Field>
      {feeCents != null && (
        <StorageFeeOption id="einlagern-fee" orderId={draft.workshopOrderId} cents={feeCents} checked={draft.billStorageFee} onChange={(billStorageFee) => update({ billStorageFee })} />
      )}
      <OdometerField draft={draft} update={update} />
    </>
  )
}

type SectionsProps = {
  steps: readonly EinlagernStep[]
  step: EinlagernStep
  onStep: (step: EinlagernStep) => void
  existing: TyreSet | null | undefined
  presetCustomer: string | null | undefined
  draft: EinlagernDraft
  update: Patch
  hydrate: Patch
  vehicles: VehicleOption[]
  locations: StorageLocation[]
  /** A save attempt was refused. */
  showErrors: boolean
  /** The user edited the draft: empty required fields show their error. */
  touched: boolean
  bin: BinOccupancyGate
  measurement: React.ReactNode
  sameSeasonSets: TyreSet[]
  onReuse: (set: TyreSet) => void
  suggestOpenOrder: boolean
}

/** Stepper and the three sections of the dialog form (the measurement body comes from the measurement form hook). */
export function EinlagernSections(props: SectionsProps) {
  const { steps, step, onStep, existing, draft, update, hydrate } = props
  const showErrors = props.showErrors || props.touched
  const vehicleId = draft.vehicleId || existing?.vehicleId
  const customerId = existing?.customerId ?? draft.customer?.id
  return (
    <>
      <EinlagernStepper steps={steps} step={step} onStep={onStep} />
      {!existing && (
        <EinlagernSection id="set" active={step === 'set'}>
          <SetSectionFields draft={draft} update={update} vehicles={props.vehicles} showErrors={showErrors} presetCustomer={Boolean(props.presetCustomer)}
            sameSeasonSets={props.sameSeasonSets} onReuse={props.onReuse} />
          <NextStepButton onClick={() => onStep('measurement')} />
        </EinlagernSection>
      )}
      <EinlagernSection id="measurement" active={step === 'measurement'}>
        {props.measurement}
        <NextStepButton onClick={() => onStep('storage')} />
      </EinlagernSection>
      <EinlagernSection id="storage" active={step === 'storage'}>
        <StorageSectionFields draft={draft} update={update} hydrate={hydrate} locations={props.locations}
          vehicleId={vehicleId} customerId={customerId} showErrors={showErrors} feeOpen={existing?.storageFeeOpen} storedRimType={existing?.rimType} bin={props.bin}
          suggestOpenOrder={props.suggestOpenOrder} />
      </EinlagernSection>
    </>
  )
}
