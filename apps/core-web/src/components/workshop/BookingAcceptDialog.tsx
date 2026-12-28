import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

import {
  useBookingRequestMatch,
  type AcceptBookingRequestPayload,
  type BookingRequestItem,
  type BookingRequestMatch,
} from '@/api/online-booking'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RescheduleSlotPicker } from '@/features/workshop/booking-requests/RescheduleSlotPicker'
import type { RescheduleSlot } from '@/features/workshop/booking-requests/reschedule-slot'
import { Skeleton } from '@/components/ui/skeleton'
import {
  buildAcceptPayload,
  customerHitsKey,
  initialSelection,
  isSelectionComplete,
  offersPhoneSave,
  type AcceptSelection,
} from '@/features/booking-requests/accept-selection'
import {
  customerOptions,
  NEW_KEY,
  selectedKey,
  vehicleOptions,
  type ChoiceCopy,
} from '@/features/booking-requests/accept-options'
import type { NewRecordIssue } from '@/features/booking-requests/new-record-fields'
import type { OwnerConflictVehicle } from '@/features/booking-requests/owner-conflict'
import { AttachForm } from '@/components/workshop/BookingRequestOpenOrder'
import { useInitialFocus } from '@/features/booking-requests/use-initial-focus'
import { useNewRecords } from '@/features/booking-requests/use-new-records'
import { BookingAcceptChoice } from './BookingAcceptChoice'
import { NewCustomerFields, NewVehicleFields } from './BookingNewRecordFields'
import { BookingVehiclePicker } from './BookingVehiclePicker'

type SectionProps = {
  match: BookingRequestMatch
  selection: AcceptSelection
  copy: ChoiceCopy
  records: ReturnType<typeof useNewRecords>
  requester: BookingRequestItem
  onChange: (patch: Partial<AcceptSelection>) => void
}

function CustomerSection({ match, selection, copy, records, requester, onChange }: SectionProps) {
  const { t } = useTranslation('workshop')
  const options = customerOptions(match, selection, copy, requester)
  return (
    <div className="space-y-2">
      <BookingAcceptChoice
        name="booking-request-customer"
        legend={t('bookingRequests.customerSection')}
        hint={match.customerStatus === 'CANDIDATES' ? t('bookingRequests.candidatesHint') : undefined}
        options={options}
        selectedKey={selectedKey(selection.customer)}
        onSelect={(key) => {
          const option = options.find((entry) => entry.key === key)
          onChange({ customer: option && key !== NEW_KEY ? { kind: 'existing', id: key, name: option.label } : { kind: 'new' } })
        }}
        testId="booking-request-candidates"
      />
      {selection.customer?.kind === 'new' ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id="booking-request-new-company"
            checked={selection.company === true}
            onCheckedChange={(checked) => onChange({ company: checked === true })}
          />
          <Label htmlFor="booking-request-new-company" className="flex min-h-11 flex-1 items-center font-normal">
            {t('bookingRequests.newCustomerCompany')}
          </Label>
        </div>
      ) : null}
      {selection.customer?.kind === 'new' ? (
        <NewCustomerFields company={selection.company === true} values={records.values} onEdit={records.onEdit} />
      ) : null}
      <BillToCustomerPicker
        value={null}
        testId="booking-request-customer-search"
        labels={{
          none: t('bookingRequests.customerSearch'),
          search: t('bookingRequests.customerSearchPlaceholder'),
          loading: t('bookingRequests.searchLoading'),
          empty: t('bookingRequests.searchEmpty'),
          clear: t('bookingRequests.cancel'),
          ariaLabel: t('bookingRequests.customerSearch'),
        }}
        onChange={(customer) => {
          if (customer) onChange({ customer: { kind: 'existing', id: customer.id, name: customer.name } })
        }}
      />
    </div>
  )
}

function VehicleSection({ match, selection, copy, records, onChange }: SectionProps) {
  const { t } = useTranslation('workshop')
  const options = vehicleOptions(match, selection, copy)
  return (
    <div className="space-y-2">
      <BookingAcceptChoice
        name="booking-request-vehicle"
        legend={t('bookingRequests.vehicleSection')}
        options={options}
        selectedKey={selectedKey(selection.vehicle)}
        onSelect={(key) => {
          const option = options.find((entry) => entry.key === key)
          onChange({ vehicle: option && key !== NEW_KEY ? { kind: 'existing', id: key, label: option.label } : { kind: 'new' } })
        }}
        testId="booking-request-vehicle"
      />
      {selection.vehicle?.kind === 'new' ? <NewVehicleFields values={records.values} onEdit={records.onEdit} /> : null}
      <BookingVehiclePicker
        selectedId={selection.vehicle?.kind === 'existing' ? selection.vehicle.id : null}
        onPick={(vehicle) => onChange({ vehicle: { kind: 'existing', ...vehicle } })}
      />
    </div>
  )
}

/** AUT-3778: the customer record changes only when the advisor ticks this. */
function SavePhoneOption({ phone, checked, onChange }: { phone: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex items-center gap-2" data-testid="booking-request-save-phone">
      <Checkbox id="booking-request-save-phone" checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor="booking-request-save-phone" className="flex min-h-11 flex-1 flex-wrap items-center gap-x-1 font-normal">
        {t('bookingRequests.savePhone')}
        <span className="text-muted-foreground">{phone}</span>
      </Label>
    </div>
  )
}

type SlotProps = { request: BookingRequestItem; reschedule: boolean; slot: RescheduleSlot | null; onSlot: (slot: RescheduleSlot | null) => void }

/** The one line under the confirm button: an open choice comes before an invalid new value. */
function disabledReasonKey(selection: AcceptSelection, issue: NewRecordIssue | null) {
  if (!isSelectionComplete(selection)) return 'bookingRequests.selectionMissing' as const
  return issue ? (`bookingRequests.newRecord.${issue}` as const) : null
}

/** An open choice or an invalid new value disables the confirm button, which says why directly under it. */
function AcceptFooter({
  selection,
  issue,
  pending,
  slotProps,
  onCancel,
  onConfirm,
}: {
  selection: AcceptSelection
  issue: NewRecordIssue | null
  pending: boolean
  slotProps: SlotProps
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('workshop')
  const { reschedule } = slotProps
  const reason = disabledReasonKey(selection, issue)
  const blocked = pending || reason !== null || (reschedule && slotProps.slot === null)
  return (
    <DialogFooter className="gap-2">
      <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
        {t('bookingRequests.cancel')}
      </Button>
      <div className="flex flex-col gap-1">
        <Button
          data-accept-confirm=""
          className="max-md:min-h-11"
          disabled={blocked}
          aria-describedby={disabledReasonDescribedBy('booking-accept-incomplete', reason)}
          onClick={onConfirm}
        >
          {t(reschedule ? 'bookingRequests.rescheduleConfirm' : 'bookingRequests.acceptConfirm')}
        </Button>
        <DisabledReason id="booking-accept-incomplete" reason={reason && t(reason)} />
      </div>
    </DialogFooter>
  )
}

function SelectionForm({
  match,
  pending,
  slotProps,
  onCancel,
  onConfirm,
  onEdited,
}: {
  match: BookingRequestMatch
  pending: boolean
  slotProps: SlotProps
  onCancel: () => void
  onConfirm: (payload: AcceptBookingRequestPayload) => void
  onEdited: () => void
}) {
  const { t } = useTranslation('workshop')
  const [selection, setSelection] = useState<AcceptSelection>(() => initialSelection(match, slotProps.request))
  const copy = {
    blocked: t('bookingRequests.candidateBlocked'),
    ownerOther: t('bookingRequests.ownerOther'),
    createNew: t('bookingRequests.createNew'),
    holder: (plate: string, owner: string) => t('bookingRequests.plateHolder', { plate, owner }),
    nameDiffers: t('bookingRequests.nameDiffers', { name: slotProps.request.customerName }),
  }
  const access = useAccess()
  const phone = slotProps.request.phone
  const phoneSaveOffered = can(access, 'customer.update') && offersPhoneSave(phone, match, selection)
  const records = useNewRecords(slotProps.request, selection, onEdited)
  const formRef = useInitialFocus<HTMLDivElement>()
  const section = {
    match,
    selection,
    copy,
    records,
    requester: slotProps.request,
    // A tick belongs to the customer it was made for.
    onChange: (patch: Partial<AcceptSelection>) => {
      onEdited()
      setSelection((prev) => ({ ...prev, ...(patch.customer ? { savePhone: false } : {}), ...patch }))
    },
  }
  return (
    <div ref={formRef} className="space-y-4">
      <div className="space-y-4">
        <CustomerSection {...section} />
        {phoneSaveOffered && phone ? (
          <SavePhoneOption phone={phone} checked={selection.savePhone === true} onChange={(savePhone) => section.onChange({ savePhone })} />
        ) : null}
        <VehicleSection {...section} />
        {slotProps.reschedule ? (
          <RescheduleSlotPicker
            key={slotProps.request.id}
            request={slotProps.request}
            selected={slotProps.slot}
            onSelect={slotProps.onSlot}
          />
        ) : null}
      </div>
      <AcceptFooter
        selection={selection}
        issue={records.issue}
        pending={pending}
        slotProps={slotProps}
        onCancel={onCancel}
        onConfirm={() => onConfirm({ ...buildAcceptPayload(selection, match, phoneSaveOffered), ...records.payload })}
      />
    </div>
  )
}

function MatchError({ onCancel, onRetry }: { onCancel: () => void; onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const ref = useInitialFocus<HTMLDivElement>()
  return (
    <div ref={ref} className="space-y-4">
      <div role="alert" className="text-sm text-destructive">
        {t('bookingRequests.matchFailed')}
      </div>
      <DialogFooter className="gap-2">
        <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
          {t('bookingRequests.cancel')}
        </Button>
        <Button data-accept-confirm="" className="max-md:min-h-11" onClick={onRetry}>
          {t('bookingRequests.retry')}
        </Button>
      </DialogFooter>
    </div>
  )
}

function MatchLoader({
  slotProps,
  pending,
  onCancel,
  onConfirm,
  onEdited,
}: {
  slotProps: SlotProps
  pending: boolean
  onCancel: () => void
  onConfirm: (payload: AcceptBookingRequestPayload) => void
  onEdited: () => void
}) {
  const { t } = useTranslation('workshop')
  const match = useBookingRequestMatch(slotProps.request.id)
  if (match.data) return <SelectionForm key={customerHitsKey(match.data)} match={match.data} pending={pending} slotProps={slotProps} onCancel={onCancel} onConfirm={onConfirm} onEdited={onEdited} />
  if (match.isError) return <MatchError onCancel={onCancel} onRetry={() => void match.refetch()} />
  return <Skeleton className="h-32 w-full" aria-label={t('bookingRequests.matchLoading')} />
}

/** AUT-2330: the 409 names the plate's owner; one click retries the accept with that vehicle. */
function OwnerConflictNotice({ vehicle, pending, onUse }: { vehicle: OwnerConflictVehicle; pending: boolean; onUse: () => void }) {
  const { t } = useTranslation('workshop')
  const plate = vehicle.plate ?? vehicle.id
  return (
    <div role="alert" data-testid="booking-request-owner-conflict" className="space-y-2 rounded-md border border-destructive/50 p-3 text-sm">
      <p>
        {vehicle.ownerName
          ? t('bookingRequests.ownerConflict', { plate, owner: vehicle.ownerName })
          : t('bookingRequests.ownerConflictUnknown', { plate })}
        {vehicle.label ? <span className="block text-muted-foreground">{vehicle.label}</span> : null}
      </p>
      <Button size="sm" className="min-h-11" disabled={pending} onClick={onUse}>
        {t('bookingRequests.useVehicle')}
      </Button>
    </div>
  )
}

function dialogTitleKey(reschedule: boolean, attachTo: unknown) {
  if (reschedule) return 'bookingRequests.rescheduleTitle'
  return attachTo ? 'bookingRequests.attachTitle' : 'bookingRequests.acceptTitle'
}

/** The order the request would join: none for another slot or for a second appointment (AUT-3776). */
function attachTarget(target: BookingRequestItem | undefined, ownAppointment: boolean) {
  return ownAppointment ? null : (target?.openOrder ?? null)
}

/** AUT-3807: while the choices load, focus waits on the dialog instead of landing on a close button. */
function focusDialogItself(event: Event) {
  event.preventDefault()
  const content = event.currentTarget as HTMLElement
  content.focus()
}

export function BookingAcceptDialog({
  target,
  label,
  reschedule,
  separate = false,
  slot,
  onSlot,
  pending,
  ownerConflict,
  onUseVehicle,
  onEdited,
  onCancel,
  onConfirm,
}: {
  target: BookingRequestItem | undefined
  label: string
  reschedule: boolean
  /** AUT-3776: a second appointment next to the plate's live order, so nothing is attached. */
  separate?: boolean
  slot: RescheduleSlot | null
  onSlot: (slot: RescheduleSlot | null) => void
  pending: boolean
  ownerConflict: OwnerConflictVehicle | null
  onUseVehicle: () => void
  /** AUT-3807: a value or choice changed, so a stored retry no longer matches the screen. */
  onEdited: () => void
  onCancel: () => void
  onConfirm: (payload: AcceptBookingRequestPayload) => void
}) {
  const { t } = useTranslation('workshop')
  const attachTo = attachTarget(target, reschedule || separate)
  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        aria-describedby="booking-accept-label"
        onOpenAutoFocus={focusDialogItself}
      >
        <DialogHeader>
          <DialogTitle>{t(dialogTitleKey(reschedule, attachTo))}</DialogTitle>
          <p id="booking-accept-label" className="text-sm font-medium">
            {label}
          </p>
        </DialogHeader>
        {/* Keyed by request: the selection never carries over from another request. */}
        {target && attachTo ? <AttachForm key={target.id} order={attachTo} wishSlotStartAt={target.slotStartAt} requesterName={target.customerName} pending={pending} onCancel={onCancel} onConfirm={onConfirm} /> : null}
        {ownerConflict ? <OwnerConflictNotice vehicle={ownerConflict} pending={pending} onUse={onUseVehicle} /> : null}
        {target && !attachTo ? <MatchLoader key={target.id} slotProps={{ request: target, reschedule, slot, onSlot }} pending={pending} onCancel={onCancel} onConfirm={onConfirm} onEdited={onEdited} /> : null}
      </DialogContent>
    </Dialog>
  )
}
