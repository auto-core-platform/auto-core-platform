import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { PlannerHeldBayAlert } from '@/components/workshop/planner/PlannerHeldBayAlert'
import { heldByOnlineRequestId } from '@/features/workshop/online-request-conflict'
import {
  type PlannerBooking,
  useWorkshopResources,
} from '@/api/workshop'
import { usePlannerCreateOrder } from '@/features/workshop/planner/usePlannerCreateOrder'
import { PlannerSubmitButton } from '@/components/workshop/planner/PlannerSubmitButton'
import { PlannerSelectedVehicle } from '@/components/workshop/planner/PlannerSelectedVehicle'
import { PlannerSearchResultList } from '@/components/workshop/planner/PlannerSearchResultList'
import { PlannerQuickRegisterSlot } from '@/components/workshop/planner/PlannerQuickRegisterSlot'
import { type PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { plannerSubmitReason, usePlannerSlotChecks } from '@/features/workshop/planner/usePlannerSlotChecks'
import {
  usePlannerScheduledOrder,
  usePlannerSheetLabels,
  useScheduleExistingOrder,
} from '@/features/workshop/planner/usePlannerScheduledOrder'
import { usePlannerVehiclePrefill } from '@/features/workshop/planner/usePlannerVehiclePrefill'
import { usePlannerAppointmentTypeSelection } from '@/features/workshop/planner/usePlannerAppointmentTypes'
import { PlannerResourceFields } from '@/components/workshop/planner/PlannerResourceFields'
import { PlannerDurationPicker } from '@/components/workshop/planner/PlannerDurationPicker'
import { usePlannerSearch } from '@/features/workshop/planner/usePlannerSearch'
import { MechanicAwayAlert } from '@/components/hr/MechanicAwayAlert'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { formatIsoDateTimeInZone, zonedWallClockToUtc } from '@/lib/format'
import type { components } from '@/api/generated/openapi'
import { bookablePlannerBays, type PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']
type PlannerEmployeeAway = components['schemas']['PlannerEmployeeAwayDto']

export type PlannerCreatePrefill = {
  bayId?: string
  scheduledStartAt?: string
  scheduledEndAt?: string
  /** Vehicle (and its customer) to preselect; loaded tenant-scoped, ignored with a toast when unknown. */
  vehicleId?: string
  /** Prefills "Gemeldetes Problem". */
  reportedProblem?: string
  /** An existing order without a slot: the sheet schedules it (bay, times, mechanic) instead of creating a new one. */
  orderId?: string
}

type PlannerCreateSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefill: PlannerCreatePrefill | null
  bays: PlannerBayLike[]
  timezone: string
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  employeesAway: PlannerEmployeeAway[]
}

export function PlannerCreateSheet({
  open,
  onOpenChange,
  prefill,
  bays,
  timezone,
  openings,
  holidays,
  bookings,
  employeesAway,
}: PlannerCreateSheetProps) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const { data: resources } = useWorkshopResources()
  const scheduledOrderId = open ? prefill?.orderId : undefined

  const [search, setSearch] = useState('')
  const [heldBay, setHeldBay] = useState<{ requestId: string; message: string } | null>(null)
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedVehicle, setSelectedVehicle] = useState<PlannerSearchVehicle | null>(null)
  const [bayId, setBayId] = useState('')
  const [mechanicId, setMechanicId] = useState<string | null>(null)
  const [startAt, setStartAt] = useState('')
  const [endAt, setEndAt] = useState('')
  const [reportedIssue, setReportedIssue] = useState('')
  const { createOrder, ...confirmation } = usePlannerCreateOrder(selectedVehicle, scheduledOrderId, startAt, timezone)
  const typeSelection = usePlannerAppointmentTypeSelection({
    open,
    scheduledOrderId,
    startAt,
    setEndAt,
    setReportedIssue,
  })

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), search ? 250 : 0)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!open || !prefill) return
    applyPlannerPrefill(prefill, { setBayId, setStartAt, setEndAt, setReportedIssue })
  }, [open, prefill])

  const { order: scheduledOrder, mechanicId: orderMechanicId } = usePlannerScheduledOrder(scheduledOrderId, {
    setMechanicId,
    setBayId,
    setStartAt,
    setEndAt,
  })

  const labels = usePlannerSheetLabels(scheduledOrderId, scheduledOrder?.order_number)
  usePlannerVehiclePrefill(open ? prefill?.vehicleId : undefined, setSelectedVehicle, !!selectedVehicle)

  const resetState = () => {
    setSearch('')
    setDebouncedSearch('')
    setSelectedVehicle(null)
    setBayId('')
    setMechanicId(null)
    setStartAt('')
    setEndAt('')
    setReportedIssue('')
    setHeldBay(null)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetState()
    onOpenChange(nextOpen)
  }

  const { schedule, isPending: isScheduling } = useScheduleExistingOrder(orderMechanicId, () => handleOpenChange(false))

  const { searchResults, showResults, searchLoading } = usePlannerSearch(debouncedSearch, setSelectedVehicle)

  const { selectedMechanicAway, bayCollision, mechanicOverlap, outsideHours } = usePlannerSlotChecks({
    bookings,
    employeesAway,
    openings,
    holidays,
    timezone,
    bayId,
    mechanicId,
    startAt,
    endAt,
    ignoreOrderId: scheduledOrderId,
  })

  const submitReason = plannerSubmitReason({
    orderId: scheduledOrderId,
    vehicleSelected: Boolean(selectedVehicle),
    customerId: selectedVehicle?.customer?.id,
    bayId,
    startAt,
    endAt,
    bayCollision,
  })
  const submitPending = createOrder.isPending || isScheduling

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
      })
      toast.success(t('planner.createSheet.toastScheduled'))
      await confirmation.notifyAfterCreate(order.id)
      handleOpenChange(false)
      navigate(`/workshop/orders/${order.id}`)
    } catch (error) {
      reportCreateFailure(error, t('planner.createSheet.toastCreateFailed'), setHeldBay)
    }
  }

  const mechanics = resources?.mechanics ?? []

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg max-sm:flex max-sm:flex-col max-sm:gap-0 max-sm:pb-0 max-sm:pt-[calc(1.5rem+env(safe-area-inset-top,0px))] max-sm:[&>button:first-of-type]:top-[calc(1rem+env(safe-area-inset-top,0px))] max-sm:[&_button]:min-h-11 max-sm:[&_input]:min-h-11">
        <SheetHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <SheetTitle>{labels.title}</SheetTitle>
            <SheetDescription>{labels.description}</SheetDescription>
          </div>
          <PlannerSubmitButton id="planner-submit-reason" wrapperClassName="max-w-44 shrink-0 max-sm:hidden" label={labels.submit}
            reason={submitReason} pending={submitPending} onClick={handleCreate} />
        </SheetHeader>

        <div className="mt-6 space-y-4">
          {!scheduledOrderId && (
          <div className="space-y-2">
            <Label htmlFor="planner-search" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.searchLabel')}</Label>
            <Input
              id="planner-search"
              aria-required
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('planner.createSheet.searchPlaceholder')}
            />
            {selectedVehicle && <PlannerSelectedVehicle vehicle={selectedVehicle} />}
            {searchLoading && <p className="text-xs text-muted-foreground">{t('planner.createSheet.searching')}</p>}
            {showResults && (
              <PlannerSearchResultList
                results={searchResults}
                selectedId={selectedVehicle?.id}
                onSelect={setSelectedVehicle}
              />
            )}
            <PlannerQuickRegisterSlot
              showResults={showResults}
              results={searchResults}
              selectedVehicle={selectedVehicle}
              searchTerm={debouncedSearch}
              onSelect={setSelectedVehicle}
              onSearch={setSearch}
            />
          </div>
          )}

          <PlannerResourceFields
            bays={bookablePlannerBays(bays)}
            mechanics={mechanics}
            bayId={bayId}
            onBayChange={setBayId}
            mechanicId={mechanicId}
            onMechanicChange={setMechanicId}
          />

          <PlannerDurationPicker
            selection={typeSelection}
            scheduledOrderId={scheduledOrderId}
            window={{ startAt, endAt, openings, holidays, timezone }}
            onEndChange={setEndAt}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="planner-start" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.start')}</Label>
              <Input
                id="planner-start"
                aria-required
                type="datetime-local"
                value={toLocalInputValue(startAt, timezone)}
                onChange={(event) =>
                  setStartAt(fromLocalInputValue(event.target.value, timezone))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="planner-end" className={REQUIRED_LABEL_CLASS}>{t('planner.createSheet.end')}</Label>
              <Input
                id="planner-end"
                aria-required
                type="datetime-local"
                value={toLocalInputValue(endAt, timezone)}
                onChange={(event) =>
                  setEndAt(fromLocalInputValue(event.target.value, timezone))
                }
              />
            </div>
          </div>

          {confirmation.option}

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

        {/* Phone: the primary action moves from the header to a pinned, safe-area aware footer. */}
        <SheetFooter className="sticky bottom-0 -mx-6 mt-auto border-t bg-background px-6 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 sm:hidden">
          <PlannerSubmitButton id="planner-submit-reason-mobile" wrapperClassName="flex flex-col" className="min-h-11" label={labels.submit}
            reason={submitReason} pending={submitPending} onClick={handleCreate} />
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

/** A bay held by an online request shows the held-bay alert; every other failure is a toast. */
function reportCreateFailure(
  error: unknown,
  fallback: string,
  setHeldBay: (held: { requestId: string; message: string }) => void,
) {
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

function toLocalInputValue(iso: string, timeZone: string): string {
  if (!iso) return ''
  const formatted = formatIsoDateTimeInZone(iso, timeZone)
  if (!formatted) return ''
  const [datePart, timePart] = formatted.split(' ')
  return `${datePart}T${timePart.slice(0, 5)}`
}

function fromLocalInputValue(value: string, timeZone: string): string {
  if (!value) return ''
  const [datePart, timePart] = value.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  return zonedWallClockToUtc(timeZone, year, month, day, hour, minute).toISOString()
}
