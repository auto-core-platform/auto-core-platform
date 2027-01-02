import { OrderPayerChoice } from '@/components/workshop/OrderPayerChoice'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { PlannerHeldBayAlert } from '@/components/workshop/planner/PlannerHeldBayAlert'
import { scheduleFieldErrorMessage } from '@/features/workshop/planner/planner-schedule-field-error'
import { heldByOnlineRequestId } from '@/features/workshop/online-request-conflict'
import { useWorkshopResources } from '@/api/workshop'
import { usePlannerCreateOrder } from '@/features/workshop/planner/usePlannerCreateOrder'
import { usePlannerNoticeTasks } from '@/features/workshop/planner/usePlannerNoticeTasks'
import { usePlannerFreeTimeSuggestion } from '@/features/workshop/planner/usePlannerFreeTimeSuggestion'
import { PlannerUnknownBayAlert } from '@/components/workshop/planner/PlannerUnknownBayAlert'
import { usePlannerBaySelection } from '@/features/workshop/planner/usePlannerBaySelection'
import { PlannerSubmitButton } from '@/components/workshop/planner/PlannerSubmitButton'
import { PlannerVehicleSearch } from '@/components/workshop/planner/PlannerVehicleSearch'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { plannerSubmitReason, usePlannerSlotChecks } from '@/features/workshop/planner/usePlannerSlotChecks'
import { usePlannerSlotDayData } from '@/features/workshop/planner/usePlannerSlotDayData'
import { PlannerSlotCheckNote } from '@/components/workshop/planner/PlannerSlotCheckNote'
import { PlannerBayFitNote } from '@/components/workshop/planner/PlannerBayFitNote'
import { sheetBayRequirement } from '@/features/workshop/planner/planner-bay-fit'
import {
  isRunningOnSite,
  isTimeLockedOrder,
  useScheduleError,
  usePlannerScheduledOrder,
  usePlannerSheetLabels,
  useScheduleExistingOrder,
} from '@/features/workshop/planner/usePlannerScheduledOrder'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import { PlannerSecondOrderWarning } from '@/components/workshop/planner/PlannerSecondOrderWarning'
import { PickerlOrderExistsError, usePlannerPickerlBooking } from '@/features/workshop/planner/usePlannerPickerlBooking'
import type { PickerlPlan } from '@/features/workshop/planner/planner-pickerl-plan'
import { PlannerPickerlType } from '@/components/workshop/planner/PlannerPickerlType'
import { usePlannerVehiclePrefill } from '@/features/workshop/planner/usePlannerVehiclePrefill'
import { usePlannerAppointmentTypeSelection } from '@/features/workshop/planner/usePlannerAppointmentTypes'
import { BringTimeFields } from '@/components/workshop/bring-time/BringTimeFields'
import { useNewBookingInputs } from '@/features/workshop/bring-time/use-new-booking-inputs'
import { PlannerPickupField } from '@/components/workshop/planner/PlannerPickupField'
import { PlannerScheduleNotes } from '@/components/workshop/planner/PlannerScheduleNotes'
import { PlannerResourceFields } from '@/components/workshop/planner/PlannerResourceFields'
import { PlannerWhenFields } from '@/components/workshop/planner/PlannerWhenFields'
import { PlannerWithdrawalStartNote } from '@/components/workshop/planner/PlannerWithdrawalStartNote'
import { MechanicAwayAlert } from '@/components/hr/MechanicAwayAlert'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from '@/components/ui/sheet'
import type { components } from '@/api/generated/openapi'
import { bookablePlannerBays, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'
import { guardDateSave } from '@/components/ui/date-guard'
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog'
import { usePlannerCreateDiscard } from '@/features/workshop/planner/usePlannerCreateDiscard'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

export type PlannerCreatePrefill = {
  bayId?: string
  scheduledStartAt?: string
  scheduledEndAt?: string
  /** Day of a link without a time: the first free time of `bayId` on that day is filled in. */
  suggestDate?: string
  /** Vehicle (and its customer) to preselect; loaded tenant-scoped, ignored with a toast when unknown. */
  vehicleId?: string
  /** Prefills "Gemeldetes Problem". */
  reportedProblem?: string
  /** An existing order without a slot: the sheet schedules it (bay, times, mechanic) instead of creating a new one. */
  orderId?: string
  /** A §57a appointment: the order gets the inspection task and the planner returns to the list. */
  pickerlPlan?: PickerlPlan
  /** Open campaign or recall the sheet was opened for; pre-checked to become a task of the new order. */
  noticeId?: string
}

type PlannerCreateSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefill: PlannerCreatePrefill | null
  bays: PlannerBayLike[]
  /** The planner is still loading its bays: none can be called unknown yet. */
  baysLoading?: boolean
  timezone: string
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
}

export function PlannerCreateSheet({
  open,
  onOpenChange,
  prefill,
  bays,
  baysLoading = false,
  timezone,
  openings,
  holidays,
}: PlannerCreateSheetProps) {
  const { t } = useTranslation('workshop')
  const { data: resources } = useWorkshopResources()
  const scheduledOrderId = open ? prefill?.orderId : undefined

  const { search, setSearch, debouncedSearch } = useDebouncedSearch()
  const [scheduleError, setScheduleError] = useScheduleError()
  const [heldBay, setHeldBay] = useState<{ requestId: string; message: string } | null>(null)
  const [selectedVehicle, setSelectedVehicle] = useState<PlannerSearchVehicle | null>(null)
  const { bayId, setBayId, unknownBay } = usePlannerBaySelection(bays, baysLoading)
  const [mechanicId, setMechanicId] = useState<string | null>(null)
  const [startAt, setStartAt] = useState('')
  const [endAt, setEndAt] = useState('')
  const inputs = useNewBookingInputs(timezone, !scheduledOrderId)
  const { reportedIssue, setReportedIssue } = inputs
  const { createOrder, payerChoice, ...confirmation } = usePlannerCreateOrder(selectedVehicle, scheduledOrderId, startAt, timezone)
  const pickerl = usePlannerPickerlBooking(prefill, open)
  const noticeTasks = usePlannerNoticeTasks(prefill, selectedVehicle?.id, scheduledOrderId)
  const typeSelection = usePlannerAppointmentTypeSelection({
    open: pickerl.typesOpen,
    scheduledOrderId,
    startAt,
    setEndAt,
    setReportedIssue,
  })

  useEffect(() => {
    if (!open || !prefill) return
    applyPlannerPrefill(prefill, { setBayId, setStartAt, setEndAt, setReportedIssue })
  }, [open, prefill, setBayId, setReportedIssue])
  usePlannerFreeTimeSuggestion({ open, prefill, bayId, baysLoading, startAt, endAt, setStartAt, setEndAt })

  const { order: scheduledOrder, mechanicId: orderMechanicId } = usePlannerScheduledOrder(scheduledOrderId, {
    setMechanicId,
    setBayId,
    setStartAt,
    setEndAt,
  })

  const timeLocked = isTimeLockedOrder(scheduledOrder)
  const labels = usePlannerSheetLabels(scheduledOrderId, scheduledOrder?.order_number, isRunningOnSite(scheduledOrder))
  usePlannerVehiclePrefill(open ? prefill?.vehicleId : undefined, setSelectedVehicle, !!selectedVehicle)

  const resetState = () => {
    setSearch('')
    setSelectedVehicle(null)
    setBayId('')
    setMechanicId(null)
    setStartAt('')
    setEndAt('')
    inputs.reset()
    setHeldBay(null)
    setScheduleError(null)
    noticeTasks.reset()
    confirmation.reset()
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetState()
    onOpenChange(nextOpen)
  }

  const discard = usePlannerCreateDiscard({
    open,
    prefill,
    input: {
      search,
      vehicle: selectedVehicle,
      reportedIssue,
      pickup: inputs.pickup.typed,
      appointmentTypeId: typeSelection.typeId,
      payerChanged: payerChoice.changed,
      confirmationChosen: confirmation.chosen,
      noticeTasksChanged: noticeTasks.changed,
    },
    onOpenChange: handleOpenChange,
  })

  const { schedule, isPending: isScheduling } = useScheduleExistingOrder(
    orderMechanicId,
    (orderId) => {
      handleOpenChange(false)
      pickerl.leave(orderId)
    },
    setScheduleError,
  )

  const slotDays = usePlannerSlotDayData(startAt, endAt, timezone)
  const { selectedMechanicAway, bayCollision, mechanicOverlap, outsideHours } = usePlannerSlotChecks({
    bookings: slotDays.bookings,
    employeesAway: slotDays.employeesAway,
    openings,
    holidays,
    timezone,
    bayId,
    mechanicId,
    startAt,
    endAt,
    ignoreOrderId: scheduledOrderId,
  })

  const submitReason = inputs.pickup.gate(plannerSubmitReason({
    orderId: scheduledOrderId,
    vehicleSelected: Boolean(selectedVehicle),
    customerId: selectedVehicle?.customer?.id,
    bayId,
    startAt,
    endAt,
    bayCollision,
    checking: slotDays.status === 'loading',
  }))
  const submitPending = createOrder.isPending || isScheduling || noticeTasks.attaching

  async function handleCreate() {
    if (scheduledOrderId) {
      await schedule(scheduledOrderId, { bayId, mechanicId, startAt, endAt })
      return
    }
    if (!selectedVehicle?.customer?.id) {
      toast.error(t('planner.createSheet.toastSelectVehicle'))
      return
    }

    setHeldBay(null)
    setScheduleError(null)
    try {
      const order = await createOrder.mutateAsync({
        customerId: selectedVehicle.customer.id,
        vehicleId: selectedVehicle.id,
        status: 'SCHEDULED',
        bayId,
        mechanicId,
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        reportedIssue: reportedIssue || undefined,
        appointmentTypeId: typeSelection.payloadTypeId,
        ...inputs.payload,
        ...pickerl.payload,
        ...confirmation.startAttempt(),
      })
      await payerChoice.remember()
      pickerl.assertBooked(order, startAt)
      toast.success(t('planner.createSheet.toastScheduled'))
      await noticeTasks.attach(order.id)
      await confirmation.notifyAfterCreate(order.id)
      handleOpenChange(false)
      pickerl.leave(order.id, selectedVehicle.id)
    } catch (error) {
      reportCreateFailure(confirmation.captureRefusal, error, t('planner.createSheet.toastCreateFailed'), setHeldBay, setScheduleError)
    }
  }

  const mechanics = resources?.mechanics ?? []

  return (
    <Sheet open={open} onOpenChange={discard.requestOpenChange}>
      <SheetContent onFocusCapture={discard.onFocusCapture} className="w-full overflow-y-auto sm:max-w-lg max-sm:flex max-sm:flex-col max-sm:gap-0 max-sm:pb-0 max-sm:pt-[calc(1.5rem+env(safe-area-inset-top,0px))] max-sm:[&>.sheet-close]:top-[calc(1rem+env(safe-area-inset-top,0px))] max-sm:[&_button]:min-h-11 max-sm:[&_input]:min-h-11">
        <SheetHeader className="space-y-0 sm:min-h-28 sm:pr-72">
          <div>
            <SheetTitle>{labels.title}</SheetTitle>
            <SheetDescription>{labels.description}</SheetDescription>
          </div>
        </SheetHeader>

        <div className="mt-6 space-y-4">
          {unknownBay && <PlannerUnknownBayAlert />}

          {!scheduledOrderId && (
          <PlannerVehicleSearch
            search={search}
            debouncedSearch={debouncedSearch}
            onSearch={setSearch}
            selectedVehicle={selectedVehicle}
            onSelectVehicle={setSelectedVehicle}
          />
          )}

          {noticeTasks.banner}

          <OrderPayerChoice state={payerChoice} />

          <PlannerResourceFields
            bays={bookablePlannerBays(bays)}
            mechanics={mechanics}
            bayId={bayId}
            onBayChange={discard.edit(setBayId)}
            mechanicId={mechanicId}
            onMechanicChange={discard.edit(setMechanicId)}
          />

          <PlannerBayFitNote
            requirement={sheetBayRequirement(scheduledOrderId, scheduledOrder, typeSelection.types, typeSelection.typeId)}
            bayId={bayId}
            bays={bays}
            bookings={slotDays.bookings}
            onlineRequests={slotDays.onlineRequests}
            startAt={startAt}
            endAt={endAt}
            ignoreOrderId={scheduledOrderId}
            occupancyKnown={slotDays.status === 'ready'}
            onSwitch={discard.edit(setBayId)}
          />

          <PlannerPickerlType visible={pickerl.active} />

          <PlannerWithdrawalStartNote orderId={scheduledOrderId} />

          <PlannerWhenFields
            selection={typeSelection}
            scheduledOrderId={scheduledOrderId}
            bayId={bayId}
            window={{ startAt, endAt, openings, holidays, timezone }}
            timeLocked={timeLocked}
            onBayChange={discard.edit(setBayId)}
            onStartChange={discard.edit(setStartAt)}
            onEndChange={discard.edit(setEndAt)}
          />
          <BringTimeFields hidden={!!scheduledOrderId} value={inputs.bringProps.value} onChange={discard.edit(inputs.bringProps.onChange)} startAt={startAt} timezone={timezone} />
          <PlannerPickupField pickup={inputs.pickup} endAt={endAt} />
          <PlannerScheduleNotes
            timeLocked={timeLocked}
            error={scheduleError}
            scheduledOrderId={scheduledOrderId}
            bayId={bayId}
            startAt={startAt}
            endAt={endAt}
            pending={isScheduling}
          />

          {confirmation.renderOption({
            ...inputs.payload,
            reportedIssue,
            appointmentTypeId: typeSelection.payloadTypeId,
          })}

          {!scheduledOrderId && (
          <div className="space-y-2">
            <Label htmlFor="planner-issue">{t('planner.createSheet.reportedIssue')}</Label>
            <Input
              id="planner-issue"
              value={reportedIssue}
              onChange={(event) => setReportedIssue(event.target.value)}
              placeholder={t('planner.createSheet.optional')}
            />
          </div>
          )}

          {outsideHours && (
            <Alert className="border-warning/30 bg-warning/10 text-warning">
              <AlertTitle>{t('planner.createSheet.outsideHoursTitle')}</AlertTitle>
              <AlertDescription>{t('planner.createSheet.outsideHoursDescription')}</AlertDescription>
            </Alert>
          )}

          <PlannerSlotCheckNote status={slotDays.status} onRetry={slotDays.retry} />

          <MechanicAwayAlert
            employeeAway={selectedMechanicAway}
            mechanicName={mechanics.find((m) => m.id === mechanicId)?.name}
          />

          {mechanicOverlap && (
            <Alert className="border-warning/30 bg-warning/10 text-warning">
              <AlertTitle>{t('planner.createSheet.mechanicDoubleBookedTitle')}</AlertTitle>
              <AlertDescription>
                {t('planner.createSheet.mechanicDoubleBookedDescription', {
                  orderNumber: mechanicOverlap,
                })}
              </AlertDescription>
            </Alert>
          )}

          <PayerBlockNotice block={confirmation.payer} />

          <PlannerSecondOrderWarning state={confirmation.secondOrder} pending={submitPending} blockedReason={submitReason} onConfirm={handleCreate} />
          {heldBay && <PlannerHeldBayAlert requestId={heldBay.requestId} message={heldBay.message} />}

          {bayCollision && (
            <Alert variant="destructive">
              <AlertTitle>{t('planner.createSheet.bayOccupiedTitle')}</AlertTitle>
              <AlertDescription>
                {t('planner.createSheet.bayOccupiedDescription', { orderNumber: bayCollision })}
              </AlertDescription>
            </Alert>
          )}
        </div>

        {/* Last in tab order (after the fields), pinned to the header's top right on desktop. */}
        <PlannerSubmitButton id="planner-submit-reason" wrapperClassName="absolute right-16 top-6 w-56 max-sm:hidden" label={labels.submit}
          reason={submitReason} pending={submitPending} onClick={guardDateSave(handleCreate)} />

        {/* Phone: the primary action moves from the header to a pinned, safe-area aware footer. */}
        <SheetFooter className="sticky bottom-0 -mx-6 mt-auto border-t bg-background px-6 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 sm:hidden">
          <PlannerSubmitButton id="planner-submit-reason-mobile" wrapperClassName="flex flex-col" className="min-h-11" label={labels.submit}
            reason={submitReason} pending={submitPending} onClick={guardDateSave(handleCreate)} />
        </SheetFooter>
      </SheetContent>
      <DiscardChangesDialog {...discard.confirmProps} />
    </Sheet>
  )
}

/** A bay held by an online request shows the held-bay alert; every other failure is a toast. */
function reportCreateFailure(
  captureRefusal: (error: unknown) => boolean,
  error: unknown,
  fallback: string,
  setHeldBay: (held: { requestId: string; message: string }) => void,
  setScheduleError: (message: string) => void,
) {
  if (captureRefusal(error)) return
  const fieldMessage = error instanceof PickerlOrderExistsError ? error.text : scheduleFieldErrorMessage(error, fallback)
  if (fieldMessage) {
    setScheduleError(fieldMessage)
    return
  }
  const message = getErrorMessage(error, fallback)
  const requestId = heldByOnlineRequestId(error)
  if (requestId) setHeldBay({ requestId, message })
  else toast.error(message)
}

type PrefillSetters = Record<'setBayId' | 'setStartAt' | 'setEndAt' | 'setReportedIssue', (update: (current: string) => string) => void>

/** Applies only the prefill fields the URL provided; everything else keeps its value. */
function applyPlannerPrefill(prefill: PlannerCreatePrefill, setters: PrefillSetters) {
  setters.setBayId((current) => prefill.bayId ?? current)
  setters.setStartAt((current) => prefill.scheduledStartAt ?? current)
  setters.setEndAt((current) => prefill.scheduledEndAt ?? current)
  setters.setReportedIssue((current) => prefill.reportedProblem ?? current)
}

/** The search text and the same after a short pause, so typing does not query on every key; clearing applies at once. */
function useDebouncedSearch() {
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), search ? 250 : 0)
    return () => clearTimeout(timer)
  }, [search])
  return { search, setSearch, debouncedSearch: debounced }
}
