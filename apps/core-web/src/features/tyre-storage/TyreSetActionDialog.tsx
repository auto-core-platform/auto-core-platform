import { useEffect, useState, type FormEvent } from 'react'
import { NoRackHint } from './NoRackHint'
import { TyreBinField } from './TyreBinField'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { sameBinKey, useBinOccupancyGate, type BinOccupancyGate } from './use-bin-occupancy-gate'
import { formatOdometer, orderOdometerText, parseOdometer } from './odometer-input'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { useLocations, type StorageLocation } from '@/api/locations'
import { useTyreSetAction } from '@/api/tyre-storage'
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
import { Checkbox } from '@/components/ui/checkbox'
import { useTyreMeasurementForm } from '@/features/tyre-report/TyreMeasurementForm'
import { confirmsSeasonMismatch } from '@/features/tyre-report/wheel-season'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import { WorkshopOrderPicker } from '@/components/workshop/WorkshopOrderPicker'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { toast } from 'sonner'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatDate } from '@/lib/format'
import { RimTypeChoice } from './RimTypeChoice'
import { TyreOutboundWarningNotice, outboundWarningNote } from './TyreOutboundWarningNotice'
import type { TyreOutboundWarning } from './tyre-outbound-warning'
import { TyreOwnerConfirm } from './TyreOwnerConfirm'
import { tyreOwnerNotice } from './tyre-owner'
import { useOwnerConfirm } from './use-owner-confirm'
import type { TyreSet } from '@/api/tyre-storage'
import { useOtherSetConfirm } from './use-other-set-confirm'

type ActionKind = 'check-in' | 'check-out' | 'move' | 'inspect'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  tyreSetId: string
  action: ActionKind
  currentLocationId?: string | null
  /** The set as stored: its bin for Umlagern, its rim type preselected on Einlagern. */
  currentSet?: { binLabel?: string | null; rimType?: components['schemas']['TyreRimType'] | null }
  vehicleId?: string | null
  customerId?: string | null
  initialMeasurement?: components['schemas']['TyreMeasurementResponseDto']
  /** Season of the tyre set, inherited by every measured wheel. */
  season?: components['schemas']['TyreSeason']
  /** Auslagern offers the measurement as an option and shows when the set was last measured. */
  lastMeasuredAt?: string | null
  /** Auslagern: known safety findings; confirming stays possible and is noted on the event. */
  outboundWarning?: TyreOutboundWarning | null
  /** Auslagern warns and needs a confirmation when the set belongs to another customer. */
  owner?: Pick<TyreSet, 'customerId' | 'customerName' | 'otherHolder'>
  /** Technician: racks come from the tyre storage, and there is no workshop order to pick (AUT-4182). */
  floor?: boolean
}

type ActionTitleKey =
  | 'tyreStorage.actionDialog.checkIn'
  | 'tyreStorage.actionDialog.checkOut'
  | 'tyreStorage.actionDialog.move'
  | 'workshop:tyreReport.record'

const titleKeyByAction: Record<ActionKind, ActionTitleKey> = {
  'check-in': 'tyreStorage.actionDialog.checkIn',
  'check-out': 'tyreStorage.actionDialog.checkOut',
  move: 'tyreStorage.actionDialog.move',
  inspect: 'workshop:tyreReport.record',
}

type HotelEventFields = {
  locationId: string
  binLabel: string
  odometer: string
  /** The user typed a km value: an order change no longer replaces it. */
  odometerEdited: boolean
  note: string
  workshopOrderId: string
  /** Customer of the picked order: the reference of the owner warning. */
  orderCustomerId?: string | null
  /** Picked in this dialog; `''` keeps what the set already has. */
  rimType: components['schemas']['TyreRimType'] | ''
}

function withPickedOrder(current: HotelEventFields, workshopOrderId: string, order?: { odometer?: number | null; customer_id?: string | null }): HotelEventFields {
  const fields = { ...current, workshopOrderId, orderCustomerId: order?.customer_id }
  return fields.odometerEdited ? fields : { ...fields, odometer: orderOdometerText(order) }
}

type HotelEventFieldsProps = {
  fields: HotelEventFields
  onChange: (fields: HotelEventFields) => void
  requiresLocation: boolean
  storageLocations: StorageLocation[]
  hasAnyRack: boolean
  vehicleId?: string | null
  customerId?: string | null
  preselectToday: boolean
  disabled: boolean
  bin: BinOccupancyGate
  sameBin: boolean
  floor?: boolean
}

function locationLabel(loc: StorageLocation): string {
  return loc.name && loc.name !== loc.code ? `${loc.name} · ${loc.code}` : loc.code
}

function HotelEventFields({
  fields,
  onChange,
  requiresLocation,
  storageLocations,
  hasAnyRack,
  vehicleId,
  customerId,
  preselectToday,
  disabled,
  bin,
  sameBin,
  floor,
}: HotelEventFieldsProps) {
  const { t } = useTranslation('inventory')
  const odometerInvalid = !parseOdometer(fields.odometer).valid

  return (
    <>
      {requiresLocation ? (
        <div className="space-y-2">
          <Label htmlFor="tyre-action-location">{t('tyreStorage.actionDialog.location')}</Label>
          <Select value={fields.locationId} onValueChange={(locationId) => onChange({ ...fields, locationId })} disabled={disabled}>
            <SelectTrigger id="tyre-action-location" className="min-h-11">
              <SelectValue placeholder={t('tyreStorage.actionDialog.selectRack')} />
            </SelectTrigger>
            <SelectContent>
              {storageLocations.map((loc) => (
                <SelectItem key={loc.id} value={loc.id}>
                  {locationLabel(loc)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <NoRackHint show={storageLocations.length === 0} otherRacksOnly={hasAnyRack} readOnly={floor} />
        </div>
      ) : null}
      {requiresLocation ? (
        <TyreBinField id="tyre-action-bin" label={t('tyreStorage.actionDialog.bin')} value={fields.binLabel} gate={bin}
          disabled={disabled} onChange={(binLabel) => onChange({ ...fields, binLabel })} />
      ) : null}
      {sameBin && <p id="tyre-action-bin-same" role="alert" className="text-sm text-destructive">{t('tyreStorage.actionDialog.sameBin')}</p>}
      <div className="space-y-2">
        <Label htmlFor="tyre-action-odometer">{t('tyreStorage.actionDialog.odometer')}</Label>
        <Input id="tyre-action-odometer" className="min-h-11" inputMode="numeric" enterKeyHint="next" disabled={disabled}
          aria-invalid={odometerInvalid} aria-describedby={odometerInvalid ? 'tyre-action-odometer-error' : undefined}
          value={fields.odometer} onChange={(e) => onChange({ ...fields, odometer: e.target.value, odometerEdited: true })}
          onBlur={() => { const { valid, value } = parseOdometer(fields.odometer); if (valid && value !== undefined) onChange({ ...fields, odometer: formatOdometer(String(value)) }) }} />
        {odometerInvalid && <p id="tyre-action-odometer-error" role="alert" className="text-sm text-destructive">{t('tyreStorage.actionDialog.odometerInvalid')}</p>}
      </div>
      <div className="space-y-2">
        <Label htmlFor="tyre-action-note">{t('tyreStorage.actionDialog.note')}</Label>
        <Input id="tyre-action-note" className="min-h-11" disabled={disabled} value={fields.note} onChange={(e) => onChange({ ...fields, note: e.target.value })} />
      </div>
      {!floor && (
        <div className="space-y-2">
          <Label htmlFor="tyre-action-order">{t('tyreStorage.actionDialog.workshopOrderId')}</Label>
          <WorkshopOrderPicker
            id="tyre-action-order"
            ariaLabel={t('tyreStorage.actionDialog.workshopOrderId')}
            vehicleId={vehicleId}
            customerId={customerId}
            value={fields.workshopOrderId}
            onChange={(workshopOrderId, order) => onChange(withPickedOrder(fields, workshopOrderId, order))}
            preselectToday={preselectToday}
            disabled={disabled}
          />
        </div>
      )}
    </>
  )
}

/** Einlagern and Auslagern hand the wheels over, so they usually belong to one of today's orders. */
function isHandover(action: ActionKind): boolean {
  return action === 'check-in' || action === 'check-out'
}

function ActionEventSection({ fields, onChange, bin, sameBin, requiresLocation, storageLocations, hasAnyRack, vehicleId, customerId, action, pending, supportsMeasurement, includeMeasurement, onIncludeMeasurement, lastMeasuredAt, floor }: {
  floor?: boolean
  fields: HotelEventFields
  onChange: (fields: HotelEventFields) => void
  bin: BinOccupancyGate
  sameBin: boolean
  requiresLocation: boolean
  storageLocations: StorageLocation[]
  hasAnyRack: boolean
  vehicleId?: string | null
  customerId?: string | null
  action: ActionKind
  pending: boolean
  supportsMeasurement: boolean
  includeMeasurement: boolean
  onIncludeMeasurement: (include: boolean) => void
  lastMeasuredAt?: string | null
}) {
  return (
    <div className="space-y-3">
      <HotelEventFields fields={fields} onChange={onChange} requiresLocation={requiresLocation}
        storageLocations={storageLocations} hasAnyRack={hasAnyRack} vehicleId={vehicleId} customerId={customerId}
        preselectToday={isHandover(action)} disabled={pending} bin={bin} sameBin={sameBin} floor={floor} />
      {supportsMeasurement && <MeasurementToggle checked={includeMeasurement} disabled={pending} onChange={onIncludeMeasurement}
        lastMeasuredAt={action === 'check-out' ? (lastMeasuredAt ?? null) : undefined} />}
    </div>
  )
}

/** Only an Einlagern stores a rim type; the other actions ask nothing. */
function CheckInRimChoice({ action, fields, onChange, storedRimType, disabled }: {
  action: ActionKind
  fields: HotelEventFields
  onChange: (fields: HotelEventFields) => void
  storedRimType?: components['schemas']['TyreRimType'] | null
  disabled: boolean
}) {
  if (action !== 'check-in') return null
  return (
    <RimTypeChoice id="tyre-action-rim" disabled={disabled} value={fields.rimType || storedRimType}
      onChange={(rimType) => onChange({ ...fields, rimType })} />
  )
}

/** Check-in hides the rack the set is leaving; Umlagern keeps it selectable (Fachwechsel im selben Regal). */
function useStorageLocations(action: ActionKind, floor: boolean | undefined, currentLocationId?: string | null) {
  const requiresLocation = action === 'check-in' || action === 'move'
  const { data: locations } = useLocations(floor ? { enabled: requiresLocation, tyreRacks: true } : { enabled: requiresLocation })
  const racks = (locations ?? []).filter((loc) => loc.type === 'customer_storage')
  const storageLocations = action === 'move' ? racks : racks.filter((loc) => loc.id !== currentLocationId)
  return { requiresLocation, storageLocations, hasAnyRack: racks.length > 0 }
}

function MeasurementToggle({ checked, disabled, onChange, lastMeasuredAt }: {
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
  /** `undefined`: no date line (not an Auslagern); `null`: never measured. */
  lastMeasuredAt?: string | null
}) {
  const { t } = useTranslation(['workshop', 'inventory'])
  return (
    <div className="space-y-1">
      <Label htmlFor="tyre-action-measurement" className="flex min-h-11 items-center gap-2">
        <Checkbox id="tyre-action-measurement" checked={checked} disabled={disabled}
          onCheckedChange={(next) => onChange(next === true)} />
        {t('workshop:tyreReport.record')}
      </Label>
      {lastMeasuredAt !== undefined && (
        <p className="text-sm text-muted-foreground">
          {lastMeasuredAt
            ? t('inventory:tyreStorage.einlagern.lastMeasurement', { date: formatDate(lastMeasuredAt) })
            : t('inventory:tyreStorage.einlagern.noMeasurement')}
        </p>
      )}
    </div>
  )
}

function buildActionBody(action: ActionKind, fields: HotelEventFields, measurement?: components['schemas']['CreateTyreMeasurementDto']): components['schemas']['TyreSetLocationActionDto'] {
  const places = action === 'check-in' || action === 'move'
  return {
    locationId: places ? fields.locationId : undefined,
    binLabel: places ? fields.binLabel.trim() || undefined : undefined,
    odometer: parseOdometer(fields.odometer).value,
    note: fields.note || undefined,
    workshopOrderId: fields.workshopOrderId || undefined,
    rimType: fields.rimType || undefined,
    ...(measurement ? { wheels: measurement.wheels, weightClass: measurement.weightClass } : {}),
  }
}

type OwnerConfirm = ReturnType<typeof useOwnerConfirm>

function useHotelActionSave({ tyreSetId, season, action, eventFields, onOpenChange, disabled, runAction, outboundWarning, ownerConfirm, bin }: {
  bin: BinOccupancyGate
  ownerConfirm: OwnerConfirm
  tyreSetId: string
  season: Parameters<typeof confirmsSeasonMismatch>[1]
  action: ActionKind
  eventFields: HotelEventFields
  onOpenChange: (open: boolean) => void
  disabled: boolean
  runAction: ReturnType<typeof useTyreSetAction>
  outboundWarning?: TyreOutboundWarning | null
}) {
  const { t } = useTranslation(['inventory'])
  const otherSet = useOtherSetConfirm()
  const save = async (measurement?: components['schemas']['CreateTyreMeasurementDto']) => {
    if (disabled) return
    const fields = { ...eventFields, note: outboundWarningNote(outboundWarning, eventFields.note, t) }
    const body = { ...buildActionBody(action, fields, measurement), ...bin.confirmation, confirmSeasonMismatch: confirmsSeasonMismatch(measurement?.wheels, season), ...(ownerConfirm.confirmed ? { confirmOtherOwner: true } : {}) }
    const booked = await otherSet
      .runConfirmed((confirmation) => runAction.mutateAsync({ id: tyreSetId, action, body: { ...body, ...confirmation } }))
      .catch((error: unknown) => {
        ownerConfirm.noteRefusal(error)
        throw error
      })
    if (!booked) return
    toast.success(t('inventory:tyreStorage.actionDialog.success'))
    onOpenChange(false)
  }
  const submit = async () => {
    try {
      await save()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventory:tyreStorage.actionDialog.failed')))
    }
  }
  return { save, submit, confirmDialog: otherSet.dialog }
}

function useDialogSetup(open: boolean) {
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  useKeyboardInset(open)
}

function isSameBin(action: ActionKind, fields: HotelEventFields, currentLocationId?: string | null, currentBinLabel?: string | null): boolean {
  if (action !== 'move' || !currentLocationId || fields.locationId !== currentLocationId) return false
  // An empty field sends no Fach, which the API reads as "keep the current one".
  const typed = fields.binLabel.trim() || currentBinLabel?.trim() || ''
  return sameBinKey(typed) === sameBinKey(currentBinLabel)
}

function useActionDialogState({ tyreSetId, action, floor, currentLocationId, vehicleId, currentBinLabel, owner, t }: {
  tyreSetId: string
  action: ActionKind
  floor: boolean | undefined
  currentLocationId?: string | null
  vehicleId?: string | null
  currentBinLabel?: string | null
  owner: Props['owner']
  t: TFunction<['inventory', 'common', 'workshop']>
}) {
  const { requiresLocation, storageLocations, hasAnyRack } = useStorageLocations(action, floor, currentLocationId)
  const runAction = useTyreSetAction()
  const [eventFields, setEventFields] = useState<HotelEventFields>({
    locationId: '', binLabel: '', odometer: '', odometerEdited: false, note: '', workshopOrderId: '', rimType: '',
  })
  const bin = useBinOccupancyGate({ locationId: requiresLocation ? eventFields.locationId : '', binLabel: eventFields.binLabel, excludeSetId: tyreSetId, movingSetId: action === 'move' ? tyreSetId : undefined })
  const [includeMeasurement, setIncludeMeasurement] = useState(false)
  const sameBin = isSameBin(action, eventFields, currentLocationId, currentBinLabel)
  // Auslagern hands the set out, so there another owner must be confirmed first.
  const ownerNotice = action === 'check-out' ? tyreOwnerNotice(owner, eventFields.orderCustomerId) : null
  const ownerConfirm = useOwnerConfirm(ownerNotice, `${tyreSetId}:${eventFields.workshopOrderId}`)
  const disabled = runAction.isPending || sameBin || (requiresLocation && !eventFields.locationId) || !parseOdometer(eventFields.odometer).valid || bin.blocked || ownerConfirm.required
  const reason = binBlockedReason(bin, t) ?? ownerConfirm.reason
  const supportsMeasurement = supportsMeasurementFor(action, vehicleId)
  const showMeasurement = supportsMeasurement && includeMeasurement
  return { bin, sameBin, requiresLocation, storageLocations, hasAnyRack, runAction, eventFields, setEventFields, includeMeasurement, setIncludeMeasurement, disabled, supportsMeasurement, showMeasurement, ownerConfirm, reason }
}

function supportsMeasurementFor(action: ActionKind, vehicleId?: string | null): boolean {
  return Boolean(vehicleId) && (action === 'check-in' || action === 'check-out' || action === 'inspect')
}

function confirmSubmit(event: FormEvent<HTMLFormElement>, submit: () => Promise<void>) {
  event.preventDefault()
  void submit()
}

/** DialogFooter elements must stay direct children of the form for the dialog to pin them. */
function binBlockedReason(bin: BinOccupancyGate, t: TFunction<['inventory', 'common', 'workshop']>): string | null {
  if (!bin.blocked) return null
  return t(bin.pending ? 'inventory:tyreStorage.einlagern.reason.binPending' : 'inventory:tyreStorage.einlagern.reason.binOccupied')
}

function confirmFooter(disabled: boolean, reason: string | null, t: TFunction<['inventory', 'common', 'workshop']>) {
  return (
    <DialogFooter>
      <Button type="submit" className="min-h-11" disabled={disabled} aria-describedby={disabledReasonDescribedBy('tyre-action-reason', reason)}>{t('common:actions.confirm')}</Button>
      <DisabledReason id="tyre-action-reason" reason={reason} />
    </DialogFooter>
  )
}

function measurementParts(form: ReturnType<typeof useTyreMeasurementForm>, t: TFunction<['inventory', 'common', 'workshop']>) {
  return [
    <p key="note" className="text-sm text-muted-foreground">{t('workshop:tyreReport.noHotelPhotos')}</p>,
    form.body,
    form.footer,
  ]
}

function dialogSubmitAndTail({ showMeasurement, onMeasurementSubmit, submit, measurementForm, disabled, reason, t }: {
  showMeasurement: boolean
  onMeasurementSubmit: (event: FormEvent<HTMLFormElement>) => void
  submit: () => Promise<void>
  measurementForm: ReturnType<typeof useTyreMeasurementForm>
  disabled: boolean
  reason: string | null
  t: TFunction<['inventory', 'common', 'workshop']>
}) {
  if (showMeasurement) return { onSubmit: onMeasurementSubmit, tail: measurementParts(measurementForm, t) }
  return { onSubmit: (event: FormEvent<HTMLFormElement>) => confirmSubmit(event, submit), tail: confirmFooter(disabled, reason, t) }
}

export function TyreSetActionDialog({
  open,
  onOpenChange,
  tyreSetId,
  action,
  currentLocationId,
  currentSet,
  vehicleId,
  customerId,
  initialMeasurement,
  season,
  lastMeasuredAt,
  outboundWarning,
  owner,
  floor,
}: Props) {
  const { t } = useTranslation(['inventory', 'common', 'workshop'])
  useDialogSetup(open)

  const { bin, sameBin, requiresLocation, storageLocations, hasAnyRack, runAction, eventFields, setEventFields, includeMeasurement, setIncludeMeasurement, disabled, supportsMeasurement, showMeasurement, ownerConfirm, reason } =
    useActionDialogState({ tyreSetId, action, floor, currentLocationId, vehicleId, currentBinLabel: currentSet?.binLabel, owner, t })
  const { save, submit, confirmDialog } = useHotelActionSave({ tyreSetId, season, action, eventFields, onOpenChange, disabled, runAction, outboundWarning, ownerConfirm, bin })
  const measurementForm = useTyreMeasurementForm({ onSave: save, initial: initialMeasurement, season, seasonRecord: initialMeasurement, disabled, submitBlockedReason: reason })
  const { onSubmit: onMeasurementSubmit, ...formProps } = measurementForm.formProps
  const { onSubmit, tail } = dialogSubmitAndTail({ showMeasurement, onMeasurementSubmit, submit, measurementForm, disabled, reason, t })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The form is the direct child so DialogContent pins the footer; --kb-inset lifts it above the iOS keyboard. */}
      <DialogContent fullScreenOnPhone
        className="max-h-[90dvh] sm:max-w-3xl max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px)+var(--kb-inset,0px))]">
        <form {...formProps} onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>{t(titleKeyByAction[action])}</DialogTitle>
          </DialogHeader>
          <TyreOwnerConfirm notice={ownerConfirm.notice} confirmed={ownerConfirm.confirmed} onConfirmedChange={ownerConfirm.setConfirmed} disabled={runAction.isPending} />
          <TyreOutboundWarningNotice warning={outboundWarning} />
          <ActionEventSection fields={eventFields} onChange={setEventFields} bin={bin} sameBin={sameBin} requiresLocation={requiresLocation}
            storageLocations={storageLocations} hasAnyRack={hasAnyRack} vehicleId={vehicleId} customerId={customerId} action={action}
            pending={runAction.isPending} supportsMeasurement={supportsMeasurement}
            includeMeasurement={includeMeasurement} onIncludeMeasurement={setIncludeMeasurement}
            lastMeasuredAt={lastMeasuredAt} floor={floor} />
          <CheckInRimChoice action={action} fields={eventFields} onChange={setEventFields} storedRimType={currentSet?.rimType} disabled={runAction.isPending} />
          {tail}
        </form>
      </DialogContent>
      {confirmDialog}
    </Dialog>
  )
}
