import { formatCustomerNameWithContact } from '@/lib/format-customer-name'
import { maxVehicleYear, vehicleYearProblem, VEHICLE_YEAR_MIN } from '@/components/vehicles/vehicle-year'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { VehicleIncompleteNotice } from '@/features/vehicle-incomplete/VehicleIncompleteNotice'
import type { Customer, Vehicle } from '@/api/types'
import { CustomerBlockBadge } from '@/components/customers/CustomerBlockBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { TFunction } from 'i18next'
import type { ReactNode, RefObject } from 'react'
import type { IntakeCustomerMode, NewCustomerForm, NewVehicleForm } from '@/features/workshop/intake-form'
import { fuelLevelProblem } from '@/features/workshop/intake-form'
import { useSearchHitKeys } from '@/components/ui/use-search-hits'
import { Textarea } from '@/components/ui/textarea'
import { IntakeField, RequiredField } from './IntakeRequiredField'
import { INTAKE_FIELD_IDS } from './intake-field-ids'
import { IntakeFuelQuickPick } from './IntakeFuelQuickPick'
import { UnreadableCheckbox } from './UnreadableCheckbox'

type ExistingVehicle = Vehicle & { customer: Customer | null }
type ExistingCustomer = Customer & { vehicles: Vehicle[] }

type IntakeExistingVehiclePanelProps = {
  t: TFunction<'workshop'>
  search: string
  onSearchChange: (value: string) => void
  isLoading: boolean
  vehicles: Vehicle[]
  selectedVehicle: ExistingVehicle | null
  onSelectVehicle: (vehicle: ExistingVehicle) => void
  /** A selected vehicle without customer: the action to assign one (needs vehicle write). */
  onAssignOwner?: () => void
  /** The typed term has been searched; Enter takes nothing before that. */
  settled: boolean
}

export function IntakeExistingVehiclePanel({
  t,
  search,
  onSearchChange,
  isLoading,
  vehicles,
  selectedVehicle,
  onSelectVehicle,
  onAssignOwner,
  settled,
}: IntakeExistingVehiclePanelProps) {
  const keys = useSearchHitKeys<Vehicle, HTMLDivElement>(isLoading ? [] : vehicles, (vehicle) => onSelectVehicle(vehicle as ExistingVehicle), settled && !isLoading)
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="order-intake-vehicle-search">{t('orderIntake.searchLabel')}</Label>
        <Input data-list-filter
          id="order-intake-vehicle-search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={keys.onInputKeyDown}
          placeholder={t('orderIntake.searchPlaceholder')}
        />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <IntakeVehicleList
          t={t}
          isLoading={isLoading}
          vehicles={vehicles}
          selectedVehicleId={selectedVehicle?.id}
          onSelectVehicle={onSelectVehicle}
          listRef={keys.listRef}
        />
        <IntakeSelectedVehicle t={t} selectedVehicle={selectedVehicle} onAssignOwner={onAssignOwner} />
      </div>
    </>
  )
}

function IntakeVehicleList({
  t,
  isLoading,
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  listRef,
}: {
  t: TFunction<'workshop'>
  isLoading: boolean
  vehicles: Vehicle[]
  selectedVehicleId?: string
  onSelectVehicle: (vehicle: ExistingVehicle) => void
  listRef: RefObject<HTMLDivElement | null>
}) {
  return (
    <div className="border rounded-lg">
      <div className="px-3 py-2 border-b text-sm font-medium">{t('orderIntake.vehicles')}</div>
      <div ref={listRef} className="max-h-56 overflow-auto">
        {isLoading && <div className="p-3 text-sm text-muted-foreground">{t('orderIntake.searching')}</div>}
        {!isLoading && vehicles.length === 0 && (
          <div className="p-3 text-sm text-muted-foreground">{t('orderIntake.noVehicles')}</div>
        )}
        {vehicles.map((vehicle) => (
          <button
            type="button"
            key={vehicle.id}
            onClick={() => onSelectVehicle(vehicle as ExistingVehicle)}
            className={`w-full text-left px-3 py-2 border-b last:border-b-0 hover:bg-accent ${
              selectedVehicleId === vehicle.id ? 'bg-accent' : ''
            }`}
          >
            <div className="text-sm font-medium">
              {formatVehicleLabel(vehicle)}
            </div>
            <div className="text-xs text-muted-foreground">
              {t('orderIntake.vehicleMeta', {
                vin: vehicle.vin || t('orderIntake.na'),
                plate: vehicle.plate || t('orderIntake.na'),
              })}
            </div>
            <div className="text-xs text-muted-foreground">
              {vehicle.customer
                ? t('orderIntake.customerLabel', { name: formatCustomerNameWithContact(vehicle.customer) })
                : t('orderIntake.noCustomer')}
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

function AssignOwnerButton({ show, onClick, label }: { show: boolean; onClick?: () => void; label: string }) {
  if (!show || !onClick) return null
  return (
    <Button type="button" size="sm" variant="outline" className="min-h-11" data-testid="intake-assign-owner" onClick={onClick}>
      {label}
    </Button>
  )
}

function IntakeSelectedVehicle({
  t,
  selectedVehicle,
  onAssignOwner,
}: {
  t: TFunction<'workshop'>
  selectedVehicle: ExistingVehicle | null
  onAssignOwner?: () => void
}) {
  if (!selectedVehicle) {
    return (
      <div className="border rounded-lg p-3 space-y-2">
        <div className="text-sm font-medium">{t('orderIntake.selectedVehicle')}</div>
        <div className="text-sm text-muted-foreground">{t('orderIntake.pickVehicle')}</div>
      </div>
    )
  }
  return (
    <div className="border rounded-lg p-3 space-y-2">
      <div className="text-sm font-medium">{t('orderIntake.selectedVehicle')}</div>
      <div className="text-sm">
        {formatVehicleLabel(selectedVehicle)}
      </div>
      <VehicleIncompleteNotice vehicle={selectedVehicle} />
      <div className="text-xs text-muted-foreground">
        {t('orderIntake.vehicleMeta', {
          vin: selectedVehicle.vin || t('orderIntake.na'),
          plate: selectedVehicle.plate || t('orderIntake.na'),
        })}
      </div>
      <div className="text-sm space-y-1">
        <div>
          {selectedVehicle.customer
            ? t('orderIntake.customerLabel', { name: formatCustomerNameWithContact(selectedVehicle.customer) })
            : t('orderIntake.noCustomer')}
        </div>
        <AssignOwnerButton show={!selectedVehicle.customer} onClick={onAssignOwner} label={t('intakeDashboard.assignOwner')} />
        {selectedVehicle.customer ? (
          <CustomerBlockBadge
            blockLevel={selectedVehicle.customer.block_level}
            blockReason={selectedVehicle.customer.block_reason}
          />
        ) : null}
      </div>
    </div>
  )
}

type IntakeNewVehiclePanelProps = {
  t: TFunction<'workshop'>
  newVehicle: NewVehicleForm
  onVehicleChange: (vehicle: NewVehicleForm) => void
  customerMode: IntakeCustomerMode
  onCustomerModeChange: (mode: IntakeCustomerMode) => void
  search: string
  onSearchChange: (value: string) => void
  customers: Customer[]
  selectedCustomer: ExistingCustomer | null
  onSelectCustomer: (customer: ExistingCustomer) => void
  newCustomer: NewCustomerForm
  onCustomerChange: (customer: NewCustomerForm) => void
}

export function IntakeNewVehiclePanel(props: IntakeNewVehiclePanelProps) {
  const { t, newVehicle, onVehicleChange } = props
  const set = (patch: Partial<NewVehicleForm>) => onVehicleChange({ ...newVehicle, ...patch })
  const yearError = vehicleYearProblem(newVehicle.year) === 'range'
    ? t('orderIntake.yearRange', { min: VEHICLE_YEAR_MIN, max: maxVehicleYear() })
    : undefined
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* VIN or plate is enough: each is marked only while the other is empty. */}
        <IntakeField id={INTAKE_FIELD_IDS.vin} required={!newVehicle.plate.trim()} label={t('orderIntake.vinPlaceholder')} value={newVehicle.vin} onChange={(vin) => set({ vin })} />
        <IntakeField required={!newVehicle.vin.trim()} label={t('orderIntake.platePlaceholder')} value={newVehicle.plate} onChange={(plate) => set({ plate })} />
        <IntakeField id={INTAKE_FIELD_IDS.make} required label={t('orderIntake.makePlaceholder')} value={newVehicle.make} onChange={(make) => set({ make })} />
        <IntakeField id={INTAKE_FIELD_IDS.model} required label={t('orderIntake.modelPlaceholder')} value={newVehicle.model} onChange={(model) => set({ model })} />
        <IntakeField id={INTAKE_FIELD_IDS.year} type="number" inputMode="numeric" error={yearError} label={t('orderIntake.yearPlaceholder')} value={newVehicle.year} onChange={(year) => set({ year })} />
      </div>
      <IntakeCustomerSection {...props} />
    </>
  )
}

function IntakeCustomerSection({
  t,
  customerMode,
  onCustomerModeChange,
  search,
  onSearchChange,
  customers,
  selectedCustomer,
  onSelectCustomer,
  newCustomer,
  onCustomerChange,
}: IntakeNewVehiclePanelProps) {
  return (
    <div className="border rounded-lg p-3 space-y-3">
      <div className="text-sm font-medium">{t('orderIntake.customerSection')}</div>
      <div className="flex gap-2">
        <Button type="button" variant={customerMode === 'existing' ? 'default' : 'outline'} size="sm" onClick={() => onCustomerModeChange('existing')}>
          {t('orderIntake.selectExisting')}
        </Button>
        <Button type="button" variant={customerMode === 'new' ? 'default' : 'outline'} size="sm" onClick={() => onCustomerModeChange('new')}>
          {t('orderIntake.createNew')}
        </Button>
      </div>
      {customerMode === 'existing' ? (
        <IntakeCustomerList
          t={t}
          search={search}
          onSearchChange={onSearchChange}
          customers={customers}
          selectedCustomerId={selectedCustomer?.id}
          onSelectCustomer={onSelectCustomer}
        />
      ) : (
        <IntakeNewCustomerFields t={t} newCustomer={newCustomer} onCustomerChange={onCustomerChange} />
      )}
    </div>
  )
}

function IntakeCustomerList({
  t,
  search,
  onSearchChange,
  customers,
  selectedCustomerId,
  onSelectCustomer,
}: {
  t: TFunction<'workshop'>
  search: string
  onSearchChange: (value: string) => void
  customers: Customer[]
  selectedCustomerId?: string
  onSelectCustomer: (customer: ExistingCustomer) => void
}) {
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor="order-intake-customer-search">{t('orderIntake.searchCustomersLabel')}</Label>
        <Input data-list-filter id="order-intake-customer-search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder={t('orderIntake.searchCustomersPlaceholder')} />
      </div>
      <div className="border rounded-md max-h-44 overflow-auto">
        {customers.length === 0 && <div className="p-3 text-sm text-muted-foreground">{t('orderIntake.noCustomers')}</div>}
        {customers.map((customer) => (
          <button
            type="button"
            key={customer.id}
            onClick={() => onSelectCustomer(customer as ExistingCustomer)}
            className={`w-full text-left px-3 py-2 border-b last:border-b-0 hover:bg-accent ${selectedCustomerId === customer.id ? 'bg-accent' : ''}`}
          >
            <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
              <span>{formatCustomerNameWithContact(customer)}</span>
              <CustomerBlockBadge blockLevel={customer.block_level} blockReason={customer.block_reason} />
            </div>
            <div className="text-xs text-muted-foreground">{customer.email || t('orderIntake.noEmail')} · {customer.phone || t('orderIntake.noPhone')}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

function IntakeNewCustomerFields({
  t,
  newCustomer,
  onCustomerChange,
}: {
  t: TFunction<'workshop'>
  newCustomer: NewCustomerForm
  onCustomerChange: (customer: NewCustomerForm) => void
}) {
  const set = (patch: Partial<NewCustomerForm>) => onCustomerChange({ ...newCustomer, ...patch })
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <IntakeCustomerTypeSwitch t={t} type={newCustomer.type} onChange={(type) => set({ type })} />
      <IntakeCustomerNameFields t={t} newCustomer={newCustomer} onChange={set} />
      <IntakeField label={t('orderIntake.email')} type="email" value={newCustomer.email} onChange={(email) => set({ email })} />
      <IntakeField label={t('orderIntake.phone')} type="tel" autoComplete="tel" value={newCustomer.phone} onChange={(phone) => set({ phone })} />
      <RequiredField id={INTAKE_FIELD_IDS.addressStreet} className="md:col-span-2" label={t('orderIntake.street')} value={newCustomer.addressStreet} onChange={(addressStreet) => set({ addressStreet })} autoComplete="street-address" />
      <RequiredField id={INTAKE_FIELD_IDS.addressZip} label={t('orderIntake.zip')} value={newCustomer.addressZip} onChange={(addressZip) => set({ addressZip })} autoComplete="postal-code" />
      <RequiredField id={INTAKE_FIELD_IDS.addressCity} label={t('orderIntake.city')} value={newCustomer.addressCity} onChange={(addressCity) => set({ addressCity })} autoComplete="address-level2" />
    </div>
  )
}

/** AUT-3925: "Privat / Firma" for a new customer. */
function IntakeCustomerTypeSwitch({ t, type, onChange }: { t: TFunction<'workshop'>; type: NewCustomerForm['type']; onChange: (type: NewCustomerForm['type']) => void }) {
  return (
    <div role="group" aria-label={t('orderIntake.customerType')} className="flex gap-2 md:col-span-2">
      {(['PRIVATE', 'COMPANY'] as const).map((value) => (
        <Button key={value} type="button" data-action-exempt="ui-state" className="min-h-11" variant={type === value ? 'default' : 'outline'} aria-pressed={type === value} onClick={() => onChange(value)}>
          {t(value === 'COMPANY' ? 'orderIntake.typeCompany' : 'orderIntake.typePrivate')}
        </Button>
      ))}
    </div>
  )
}

function IntakeCustomerNameFields({ t, newCustomer, onChange }: { t: TFunction<'workshop'>; newCustomer: NewCustomerForm; onChange: (patch: Partial<NewCustomerForm>) => void }) {
  if (newCustomer.type !== 'COMPANY') {
    return (
      <>
        <RequiredField id={INTAKE_FIELD_IDS.firstName} label={t('orderIntake.firstName')} value={newCustomer.firstName} onChange={(firstName) => onChange({ firstName })} autoComplete="given-name" />
        <RequiredField id={INTAKE_FIELD_IDS.lastName} label={t('orderIntake.lastName')} value={newCustomer.lastName} onChange={(lastName) => onChange({ lastName })} autoComplete="family-name" />
      </>
    )
  }
  return (
    <>
      <RequiredField id={INTAKE_FIELD_IDS.companyName} className="md:col-span-2" label={t('orderIntake.companyName')} value={newCustomer.companyName} onChange={(companyName) => onChange({ companyName })} autoComplete="organization" />
      <IntakeField className="md:col-span-2" label={t('orderIntake.vatId')} value={newCustomer.vatId} onChange={(vatId) => onChange({ vatId })} />
      <fieldset className="grid grid-cols-1 gap-3 md:col-span-2 md:grid-cols-2">
        <legend className="mb-1 text-sm font-medium">{t('orderIntake.contactPerson')}</legend>
        <IntakeField label={t('orderIntake.firstName')} autoComplete="given-name" value={newCustomer.firstName} onChange={(firstName) => onChange({ firstName })} />
        <IntakeField label={t('orderIntake.lastName')} autoComplete="family-name" value={newCustomer.lastName} onChange={(lastName) => onChange({ lastName })} />
      </fieldset>
    </>
  )
}

function fuelFieldError(t: TFunction<'workshop'>, fuelLevel: string): string | undefined {
  const problem = fuelLevelProblem(fuelLevel)
  if (!problem) return undefined
  return t(problem === 'whole' ? 'orderIntake.fuelWhole' : 'orderIntake.fuelRange')
}

function IntakeFuelField({ t, fuelLevel, fuelError, onChange, required, unreadable, onUnreadableChange }: {
  unreadable: boolean
  onUnreadableChange: (unreadable: boolean) => void
  t: TFunction<'workshop'>
  required: boolean
  fuelLevel: string
  /** The server refused the fuel level: shown at the field. */
  fuelError?: string
  onChange: (value: string) => void
}) {
  const shownError = fuelError ?? fuelFieldError(t, fuelLevel)
  return (
    <div className="space-y-1.5">
      <Label htmlFor="order-intake-fuel" className={required && !unreadable ? REQUIRED_LABEL_CLASS : undefined}>{t('orderIntake.fuelPlaceholder')}</Label>
      <Input id="order-intake-fuel" aria-required={required && !unreadable} disabled={unreadable} aria-invalid={shownError ? true : undefined} aria-describedby={shownError ? 'order-intake-fuel-error' : undefined} type="number" inputMode="numeric" min={0} max={100} value={fuelLevel} onChange={(event) => onChange(event.target.value)} />
      {unreadable ? null : <IntakeFuelQuickPick value={fuelLevel} onChange={onChange} />}
      <UnreadableCheckbox name="fuel" checked={unreadable} onChange={onUnreadableChange} />
      {shownError ? <span id="order-intake-fuel-error" role="alert" className="text-destructive text-xs">{shownError}</span> : null}
    </div>
  )
}

export function IntakeOrderFields({
  t,
  odometerField,
  fuelLevel,
  fuelError,
  notes,
  internalNote,
  onInternalNoteChange,
  onFuelLevelChange,
  onNotesChange,
  showIntakeValues = true,
  valuesRequired = true,
  fuelUnreadable,
  onFuelUnreadableChange,
}: {
  fuelUnreadable: boolean
  onFuelUnreadableChange: (unreadable: boolean) => void
  t: TFunction<'workshop'>
  odometerField: ReactNode
  fuelLevel: string
  /** The server refused the fuel level: shown at the field. */
  fuelError?: string
  notes: string
  internalNote: string
  onInternalNoteChange: (value: string) => void
  onFuelLevelChange: (value: string) => void
  onNotesChange: (value: string) => void
  /** False for a §57a create from the list: km and fuel are recorded at the real intake. */
  showIntakeValues?: boolean
  /** False for a planned order: fuel may stay empty (AUT-2836). */
  valuesRequired?: boolean
}) {
  return (
    <div className="border rounded-lg p-3 space-y-3">
      <div className="text-sm font-medium">{t('orderIntake.orderIntakeSection')}</div>
      {showIntakeValues ? <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {odometerField}
        <IntakeFuelField t={t} required={valuesRequired} fuelLevel={fuelLevel} fuelError={fuelError} onChange={onFuelLevelChange} unreadable={fuelUnreadable} onUnreadableChange={onFuelUnreadableChange} />
      </div> : null}
      <div className="space-y-1.5">
        <Label htmlFor="order-intake-notes">{t('orderIntake.notesLabel')}</Label>
        <Textarea
          id="order-intake-notes"
          className="w-full min-h-20 rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="order-intake-internal-note">{t('orderIntake.internalNote')}</Label>
        <Textarea
          id="order-intake-internal-note"
          className="w-full min-h-20 rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder={t('orderIntake.internalNotePlaceholder')}
          value={internalNote}
          onChange={(event) => onInternalNoteChange(event.target.value)}
        />
      </div>
    </div>
  )
}
