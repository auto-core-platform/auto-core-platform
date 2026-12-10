import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { PlannerHeldBayAlert } from '@/components/workshop/planner/PlannerHeldBayAlert'
import { heldByOnlineRequestId } from '@/features/workshop/online-request-conflict'
import {
  type PlannerBooking,
  useCreateWorkshopOrder,
  useUpdateWorkshopOrder,
  useWorkshopOrder,
  useWorkshopResources,
} from '@/api/workshop'
import { PlannerSelectedVehicle } from '@/components/workshop/planner/PlannerSelectedVehicle'
import { PlannerSearchResultList } from '@/components/workshop/planner/PlannerSearchResultList'
import { type PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import { usePlannerVehiclePrefill } from '@/features/workshop/planner/usePlannerVehiclePrefill'
import { usePlannerSearch } from '@/features/workshop/planner/usePlannerSearch'
import { MechanicAwayAlert } from '@/components/hr/MechanicAwayAlert'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  getEffectiveHours,
  intervalsOverlap,
  isOutsideEffectiveHours,
} from '@/features/workshop/planner/planner-hours'
import { formatLocalDate } from '@/features/workshop/planner/planner-time'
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
  const createOrder = useCreateWorkshopOrder()
  const updateOrder = useUpdateWorkshopOrder()
  const { data: resources } = useWorkshopResources()
  const scheduledOrderId = open ? prefill?.orderId : undefined
  const { data: scheduledOrder } = useWorkshopOrder(scheduledOrderId ?? '')
  const orderMechanicId = scheduledOrder?.mechanicId ?? scheduledOrder?.mechanic_id ?? null

  const [search, setSearch] = useState('')
  const [heldBay, setHeldBay] = useState<{ requestId: string; message: string } | null>(null)
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedVehicle, setSelectedVehicle] = useState<PlannerSearchVehicle | null>(null)
  const [bayId, setBayId] = useState('')
  const [mechanicId, setMechanicId] = useState<string | null>(null)
  const [startAt, setStartAt] = useState('')
  const [endAt, setEndAt] = useState('')
  const [reportedIssue, setReportedIssue] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (!open || !prefill) return
    applyPlannerPrefill(prefill, { setBayId, setStartAt, setEndAt, setReportedIssue })
  }, [open, prefill])

  const appliedOrderRef = useRef<string | null>(null)
  useEffect(() => {
    if (!scheduledOrderId) {
      appliedOrderRef.current = null
      return
    }
    if (!scheduledOrder || scheduledOrder.id !== scheduledOrderId || appliedOrderRef.current === scheduledOrderId) return
    appliedOrderRef.current = scheduledOrderId
    const orderBay = scheduledOrder.bayId ?? scheduledOrder.bay_id
    const orderStart = scheduledOrder.scheduledStartAt ?? scheduledOrder.scheduled_start_at
    const orderEnd = scheduledOrder.scheduledEndAt ?? scheduledOrder.scheduled_end_at
    setMechanicId((current) => current ?? orderMechanicId)
    setBayId((current) => current || orderBay || '')
    setStartAt((current) => current || orderStart || '')
    setEndAt((current) => current || orderEnd || '')
  }, [scheduledOrderId, scheduledOrder, orderMechanicId])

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

  const { searchResults, showResults, searchLoading } = usePlannerSearch(debouncedSearch, setSelectedVehicle)

  const startDate = startAt ? formatLocalDate(new Date(startAt), timezone) : null
  const effectiveHours = startDate
    ? getEffectiveHours(startDate, openings, holidays)
    : null

  const selectedMechanicAway = useMemo(() => {
    if (!mechanicId || !startDate) return null
    return employeesAway.find(
      (away) =>
        away.employeeId === mechanicId &&
        away.startOn <= startDate &&
        away.endOn >= startDate,
    )
  }, [employeesAway, mechanicId, startDate])

  const bayCollision = useMemo(() => {
    if (!bayId || !startAt || !endAt) return null
    const start = new Date(startAt)
    const end = new Date(endAt)
    const hit = bookings.find(
      (booking) =>
        booking.orderId !== scheduledOrderId &&
        booking.bayId === bayId &&
        intervalsOverlap(
          start,
          end,
          new Date(booking.scheduledStartAt),
          new Date(booking.scheduledEndAt),
        ),
    )
    return hit?.orderNumber ?? null
  }, [bayId, startAt, endAt, bookings, scheduledOrderId])

  const mechanicOverlap = useMemo(() => {
    if (!mechanicId || !startAt || !endAt) return null
    const start = new Date(startAt)
    const end = new Date(endAt)
    const hit = bookings.find(
      (booking) =>
        booking.orderId !== scheduledOrderId &&
        booking.mechanicId === mechanicId &&
        intervalsOverlap(
          start,
          end,
          new Date(booking.scheduledStartAt),
          new Date(booking.scheduledEndAt),
        ),
    )
    return hit?.orderNumber ?? null
  }, [mechanicId, startAt, endAt, bookings, scheduledOrderId])

  const outsideHours =
    startAt &&
    endAt &&
    startDate &&
    effectiveHours &&
    isOutsideEffectiveHours(
      new Date(startAt),
      new Date(endAt),
      effectiveHours,
      timezone,
      startDate,
    )

  const canSubmit =
    (!!scheduledOrderId || !!selectedVehicle?.customer?.id) &&
    !!bayId &&
    !!startAt &&
    !!endAt &&
    new Date(endAt) > new Date(startAt) &&
    !bayCollision &&
    !createOrder.isPending &&
    !updateOrder.isPending

  async function handleSchedule(orderId: string) {
    try {
      await updateOrder.mutateAsync({
        id: orderId,
        bayId,
        ...(mechanicId !== orderMechanicId ? { mechanicId } : {}),
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
      })
      toast.success(t('planner.createSheet.toastScheduled'))
      handleOpenChange(false)
      navigate(`/workshop/orders/${orderId}`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('planner.createSheet.toastCreateFailed')))
    }
  }

  async function handleCreate() {
    if (scheduledOrderId) {
      await handleSchedule(scheduledOrderId)
      return
    }
    const customerId = selectedVehicle?.customer?.id
    if (!selectedVehicle || !customerId) {
      toast.error(t('planner.createSheet.toastSelectVehicle'))
      return
    }

    setHeldBay(null)
    try {
      const order = await createOrder.mutateAsync({
        customerId,
        vehicleId: selectedVehicle.id,
        status: 'SCHEDULED',
        bayId,
        mechanicId,
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        reportedIssue: reportedIssue || undefined,
      })
      toast.success(t('planner.createSheet.toastScheduled'))
      handleOpenChange(false)
      navigate(`/workshop/orders/${order.id}`)
    } catch (error) {
      const message = getErrorMessage(error, t('planner.createSheet.toastCreateFailed'))
      const requestId = heldByOnlineRequestId(error)
      if (requestId) setHeldBay({ requestId, message })
      else toast.error(message)
    }
  }

  const mechanics = resources?.mechanics ?? []

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg max-sm:flex max-sm:flex-col max-sm:gap-0 max-sm:pb-0 max-sm:pt-[calc(1.5rem+env(safe-area-inset-top,0px))] max-sm:[&>button:first-of-type]:top-[calc(1rem+env(safe-area-inset-top,0px))] max-sm:[&_button]:min-h-11 max-sm:[&_input]:min-h-11">
        <SheetHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <SheetTitle>{scheduledOrderId ? t('planner.createSheet.scheduleTitle') : t('planner.createSheet.title')}</SheetTitle>
            <SheetDescription>
              {scheduledOrderId
                ? t('planner.createSheet.scheduleDescription', { orderNumber: scheduledOrder?.order_number ?? '…' })
                : t('planner.createSheet.description')}
            </SheetDescription>
          </div>
          <Button className="max-sm:hidden" onClick={handleCreate} disabled={!canSubmit}>
            {scheduledOrderId ? t('planner.createSheet.scheduleButton') : t('planner.createSheet.createButton')}
          </Button>
        </SheetHeader>

        <div className="mt-6 space-y-4">
          {!scheduledOrderId && (
          <div className="space-y-2">
            <Label htmlFor="planner-search">{t('planner.createSheet.searchLabel')}</Label>
            <Input
              id="planner-search"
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
          </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>{t('planner.createSheet.bay')}</Label>
              <Select value={bayId} onValueChange={setBayId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('planner.createSheet.selectBay')} />
                </SelectTrigger>
                <SelectContent>
                  {bookablePlannerBays(bays).map((bay) => (
                    <SelectItem key={bay.id} value={bay.id}>{bay.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('planner.createSheet.mechanicOptional')}</Label>
              <Select
                value={mechanicId ?? 'none'}
                onValueChange={(value) => setMechanicId(value === 'none' ? null : value)}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t('planner.createSheet.unassigned')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('planner.createSheet.unassigned')}</SelectItem>
                  {mechanics.map((mechanic) => (
                    <SelectItem key={mechanic.id} value={mechanic.id}>
                      {mechanic.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="planner-start">{t('planner.createSheet.start')}</Label>
              <Input
                id="planner-start"
                type="datetime-local"
                value={toLocalInputValue(startAt, timezone)}
                onChange={(event) =>
                  setStartAt(fromLocalInputValue(event.target.value, timezone))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="planner-end">{t('planner.createSheet.end')}</Label>
              <Input
                id="planner-end"
                type="datetime-local"
                value={toLocalInputValue(endAt, timezone)}
                onChange={(event) =>
                  setEndAt(fromLocalInputValue(event.target.value, timezone))
                }
              />
            </div>
          </div>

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
          <Button className="min-h-11" onClick={handleCreate} disabled={!canSubmit}>
            {scheduledOrderId ? t('planner.createSheet.scheduleButton') : t('planner.createSheet.createButton')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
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
