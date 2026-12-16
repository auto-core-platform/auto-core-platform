import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateLoanerVehicle } from '@/api/loaner-vehicles'
import { useCreateVehicle } from '@/api/vehicles'
import { useWorkshopSearch } from '@/api/workshop'
import type { Vehicle } from '@/api/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

type NewHouseVehicle = { plate: string; vin: string; make: string; model: string; year: string }

const EMPTY_HOUSE_VEHICLE: NewHouseVehicle = { plate: '', vin: '', make: '', model: '', year: '' }

function vehicleSearchLabel(vehicle: Vehicle) {
  const plate = vehicle.plate ? ` · ${vehicle.plate}` : ''
  return `${vehicle.year} ${vehicle.make} ${vehicle.model}${plate}`
}

/** Only vehicles without a customer holder (house vehicles) may join the fleet. */
function hasCustomerHolder(vehicle: { customer_id?: string | null; customer?: unknown }) {
  return Boolean(vehicle.customer_id || vehicle.customer)
}

function parseYear(value: string) {
  const year = Number(value)
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null
}

function isHouseVehicleComplete(house: NewHouseVehicle) {
  return Boolean(house.make.trim() && house.model.trim() && parseYear(house.year))
}

const ALREADY_IN_FLEET_CODE = 'LOANER_VEHICLE_ALREADY_IN_FLEET'

function VehiclePicker({
  selected,
  error,
  onSelect,
}: {
  selected: Vehicle | null
  error?: string | null
  onSelect: (vehicle: Vehicle) => void
}) {
  const { t } = useTranslation('workshop')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250)
    return () => clearTimeout(timer)
  }, [search])

  const { data, isFetching } = useWorkshopSearch(debouncedSearch)
  const found = data?.data?.vehicles?.filter((vehicle) => vehicle.id) ?? []
  const selectable = found.filter((vehicle) => !hasCustomerHolder(vehicle))
  const hiddenCount = found.length - selectable.length

  return (
    <div className='space-y-2'>
      <Label htmlFor='loaner-vehicle-search'>{t('loaner.searchVehicle')}</Label>
      <Input
        id='loaner-vehicle-search'
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('loaner.searchVehiclePlaceholder')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'loaner-vehicle-error' : undefined}
      />
      {error ? (
        <p id='loaner-vehicle-error' role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      ) : null}
      {selectable.length > 0 ? (
        <ul className='max-h-40 overflow-y-auto rounded-md border border-border text-sm'>
          {selectable.map((vehicle) => (
            <li key={vehicle.id}>
              <button
                type='button'
                className='flex min-h-11 w-full items-center px-3 py-2 text-left hover:bg-muted/50'
                onClick={() => onSelect(vehicle)}
              >
                {vehicleSearchLabel(vehicle)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {hiddenCount > 0 ? (
        <p className='text-sm text-muted-foreground' data-testid='loaner-customer-vehicles-hidden'>
          {t('loaner.customerVehiclesHidden', { count: hiddenCount })}
        </p>
      ) : null}
      {debouncedSearch.trim().length >= 2 && data && !isFetching && selectable.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('loaner.noHouseVehicleFound')}</p>
      ) : null}
      {selected ? (
        <p className='text-sm text-muted-foreground'>
          {t('loaner.selected', { label: vehicleSearchLabel(selected) })}
        </p>
      ) : null}
    </div>
  )
}

function HouseVehicleField({
  field,
  label,
  value,
  error,
  onChange,
}: {
  field: keyof NewHouseVehicle
  label: string
  value: string
  error?: string
  onChange: (value: string) => void
}) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={`loaner-new-${field}`}>{label}</Label>
      <Input
        id={`loaner-new-${field}`}
        value={value}
        inputMode={field === 'year' ? 'numeric' : undefined}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <p className='text-sm text-destructive'>{error}</p> : null}
    </div>
  )
}

function HouseVehicleForm({
  house,
  showErrors,
  onChange,
}: {
  house: NewHouseVehicle
  showErrors: boolean
  onChange: (house: NewHouseVehicle) => void
}) {
  const { t } = useTranslation('workshop')
  const required = showErrors ? t('loaner.newVehicle.required') : undefined
  const yearError =
    showErrors && !parseYear(house.year) ? t('loaner.newVehicle.yearInvalid') : undefined
  const bind = (field: keyof NewHouseVehicle) => (value: string) => onChange({ ...house, [field]: value })

  return (
    <div className='space-y-3' data-testid='loaner-new-vehicle-form'>
      <HouseVehicleField field='plate' label={t('loaner.newVehicle.plate')} value={house.plate} onChange={bind('plate')} />
      <HouseVehicleField field='vin' label={t('loaner.newVehicle.vin')} value={house.vin} onChange={bind('vin')} />
      <HouseVehicleField
        field='make'
        label={t('loaner.newVehicle.make')}
        value={house.make}
        error={house.make.trim() ? undefined : required}
        onChange={bind('make')}
      />
      <HouseVehicleField
        field='model'
        label={t('loaner.newVehicle.model')}
        value={house.model}
        error={house.model.trim() ? undefined : required}
        onChange={bind('model')}
      />
      <HouseVehicleField
        field='year'
        label={t('loaner.newVehicle.year')}
        value={house.year}
        error={yearError}
        onChange={bind('year')}
      />
    </div>
  )
}

function useAddLoanerVehicle(open: boolean, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const createLoanerVehicle = useCreateLoanerVehicle()
  const createVehicle = useCreateVehicle()
  const [vehicleError, setVehicleError] = useState<string | null>(null)

  // The dialog stays mounted, so a refusal must not outlive a close.
  useEffect(() => {
    if (!open) setVehicleError(null)
  }, [open])

  async function addToFleet(vehicleId: string, displayName: string) {
    setVehicleError(null)
    try {
      await createLoanerVehicle.mutateAsync({ vehicleId, displayName })
      toast.success(t('loaner.toast.vehicleAdded'))
      onDone()
    } catch (error) {
      const message = getErrorMessage(error, t('loaner.toast.saveFailed'))
      if (getErrorCode(error) === ALREADY_IN_FLEET_CODE) setVehicleError(message)
      else toast.error(message)
    }
  }

  async function createHouseVehicle(house: NewHouseVehicle): Promise<Vehicle | null> {
    try {
      return (await createVehicle.mutateAsync({
        make: house.make.trim(),
        model: house.model.trim(),
        year: parseYear(house.year) ?? 0,
        plate: house.plate.trim() || undefined,
        vin: house.vin.trim() || undefined,
      })) as Vehicle
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
      return null
    }
  }

  return { addToFleet, createHouseVehicle, vehicleError, clearVehicleError: () => setVehicleError(null), pending: createLoanerVehicle.isPending || createVehicle.isPending }
}

type LoanerAddVehicleDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function LoanerAddVehicleDialog({ open, onOpenChange }: LoanerAddVehicleDialogProps) {
  const { t } = useTranslation('workshop')
  const [selected, setSelected] = useState<Vehicle | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [creatingNew, setCreatingNew] = useState(false)
  const [house, setHouse] = useState<NewHouseVehicle>(EMPTY_HOUSE_VEHICLE)
  const [showErrors, setShowErrors] = useState(false)

  function close() {
    setSelected(null)
    setDisplayName('')
    setCreatingNew(false)
    setHouse(EMPTY_HOUSE_VEHICLE)
    setShowErrors(false)
    onOpenChange(false)
  }

  const { addToFleet, createHouseVehicle, vehicleError, clearVehicleError, pending } = useAddLoanerVehicle(open, close)

  function select(vehicle: Vehicle) {
    clearVehicleError()
    setSelected(vehicle)
    setDisplayName(displayName.trim() || `${vehicle.make} ${vehicle.model}`.trim())
  }

  function toggleMode() {
    clearVehicleError()
    const autoName = selected ? `${selected.make} ${selected.model}`.trim() : ''
    if (!creatingNew && displayName.trim() === autoName) setDisplayName('')
    if (!creatingNew) setSelected(null)
    setCreatingNew(!creatingNew)
  }

  async function saveNewHouseVehicle() {
    if (!isHouseVehicleComplete(house)) {
      setShowErrors(true)
      return
    }
    const created = await createHouseVehicle(house)
    if (!created) return
    // Keep the created vehicle selected so a failed fleet add is retried without creating it twice.
    const name = displayName.trim() || `${created.make} ${created.model}`.trim()
    setSelected(created)
    setDisplayName(name)
    setCreatingNew(false)
    setHouse(EMPTY_HOUSE_VEHICLE)
    setShowErrors(false)
    await addToFleet(created.id, name)
  }

  function save() {
    if (creatingNew) {
      void saveNewHouseVehicle()
      return
    }
    if (!selected?.id || !displayName.trim()) {
      toast.error(t('loaner.toast.vehicleRequired'))
      return
    }
    void addToFleet(selected.id, displayName.trim())
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('loaner.addDialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-4'>
          {creatingNew ? (
            <HouseVehicleForm house={house} showErrors={showErrors} onChange={setHouse} />
          ) : (
            <VehiclePicker selected={selected} error={vehicleError} onSelect={select} />
          )}
          <div className='space-y-2'>
            <Label htmlFor='loaner-display-name'>{t('loaner.displayName')}</Label>
            <Input
              id='loaner-display-name'
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder={t('loaner.displayNamePlaceholder')}
            />
          </div>
          <button
            type='button'
            className='min-h-11 text-sm font-medium text-primary underline-offset-4 hover:underline'
            onClick={toggleMode}
          >
            {creatingNew ? t('loaner.newVehicle.backToSearch') : t('loaner.newVehicle.open')}
          </button>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={close}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={save} disabled={pending}>
            {t('actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
