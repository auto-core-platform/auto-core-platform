import { useCallback, useMemo, type ReactNode } from 'react'
import { DndContext, DragOverlay } from '@dnd-kit/core'
import { Calendar, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { PlannerBooking } from '@/api/workshop'
import { plannerCollisionDetection } from '@/features/workshop/planner/planner-keyboard-dnd'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { WorkOrderCreateButton } from '@/features/actions/WorkOrderCreateButton'
import { Skeleton } from '@/components/ui/skeleton'
import { PlannerBookingBlock } from '@/components/workshop/planner/PlannerBookingBlock'
import { PlannerMechanicContext } from '@/components/workshop/planner/planner-mechanic-context'
import { PlannerAwayBar } from '@/components/workshop/planner/PlannerAwayBar'
import { PlannerOnlineRequestBar } from '@/components/workshop/planner/PlannerOnlineRequestBar'
import { PlannerBookingSearch } from '@/components/workshop/planner/PlannerBookingSearch'
import { onlineRequestsOutsideGrid } from '@/features/workshop/planner/online-requests-outside-grid'
import { usePlannerBookingSearch } from '@/features/workshop/planner/usePlannerBookingSearch'
import { PlannerUnassignedBar, type PlannerUnassignedOrder } from '@/components/workshop/planner/PlannerUnassignedBar'
import { PlannerOverlapNotice } from '@/components/workshop/planner/PlannerOverlapNotice'
import { PlannerAffectedFocusContext, PlannerAwayOrdersContext, PlannerHighlightContext, PlannerPendingMovesContext } from '@/components/workshop/planner/planner-pending-moves'
import { PlannerExtendContext, type PlannerExtendHandler } from '@/components/workshop/planner/planner-extend'
import { PlannerRescheduleNoticeDialog } from '@/components/workshop/planner/PlannerRescheduleNoticeDialog'
import { PlannerMoveAppointmentProvider } from '@/components/workshop/planner/PlannerMoveAppointmentProvider'
import { PlannerCancelAppointmentProvider } from '@/components/workshop/planner/PlannerCancelAppointmentProvider'
import { PlannerRescheduleNoticeContext } from '@/components/workshop/planner/planner-reschedule-notice'
import { PlannerCreateSheet } from '@/components/workshop/planner/PlannerCreateSheet'
import { PlannerOutsideHoursDialog } from '@/components/workshop/planner/PlannerOutsideHoursDialog'
import { PlannerLoadError } from '@/components/workshop/planner/PlannerLoadError'
import { PlannerEmptyState } from '@/components/workshop/planner/PlannerEmptyState'
import { PlannerModeGrid } from '@/components/workshop/planner/PlannerModeGrid'
import { PlannerDayListLink } from '@/components/workshop/planner/PlannerDayListLink'
import { PlannerDateNav } from '@/components/workshop/planner/PlannerDateNav'
import { PlannerViewToggle, type PlannerViewMode } from '@/components/workshop/planner/PlannerViewToggle'
import { PlannerAdvisorSelect, PlannerAdvisorStatus } from '@/components/workshop/planner/PlannerAdvisorFilter'
import { MY_ORDERS_ADVISOR_FILTER_VALUE } from '@/api/workshop-order-filters'
import { countFocusedBookings, intersectFocus } from '@/features/workshop/planner/planner-advisor'
import { PlannerRowModeToggle } from '@/components/workshop/planner/PlannerRowModeToggle'
import type { PlannerRowMode } from '@/features/workshop/planner/planner-view-mode'
import { PlannerCreateUrlOpener } from '@/components/workshop/planner/PlannerCreateUrlOpener'
import type { EffectiveHours, PlannerSlot } from '@/features/workshop/planner/planner-hours'
import type { usePlannerCreateSheet } from './hooks/usePlannerCreateSheet'
import type { usePlannerDragAndDrop } from './hooks/usePlannerDragAndDrop'
import type { usePlannerRescheduleNotice } from './hooks/usePlannerRescheduleNotice'
import { usePlannerAway } from './hooks/usePlannerAway'
import { useServiceAdvisorOptions } from './use-service-advisor-options'
import { PlannerMoveMechanicPrompt } from '@/components/workshop/planner/PlannerMoveMechanicPrompt'
import { useWorkshopPlannerPage } from './hooks/useWorkshopPlannerPage'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import type { PlannerBayLike } from '@/features/workshop/planner/planner-bay-label'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

function PlannerGoToSettingsButton({ to }: { to: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Button variant="outline" size="sm" className="max-md:min-h-11" asChild>
      <Link to={to}>{t('planner.page.goToSettings')}</Link>
    </Button>
  )
}

function PlannerClosedDayNotice({ show, hours }: { show: boolean; hours: EffectiveHours | null }) {
  const { t } = useTranslation('workshop')
  if (!show) return null

  const holidayName = hours?.holidayName
  const title = holidayName
    ? t('planner.grid.closedWithHoliday', { name: holidayName })
    : t('planner.page.closedTitle')

  return (
    <PlannerEmptyState
      icon={<Calendar aria-hidden />}
      title={title}
      description={t('planner.page.closedDescription')}
      settingsAction={<PlannerGoToSettingsButton to="/settings/hours" />}
    />
  )
}

type WorkshopPlannerPageViewProps = {
  t: TFunction<'workshop'>
  viewMode: PlannerViewMode
  setViewMode: (mode: PlannerViewMode) => void
  rowMode: PlannerRowMode
  setRowMode: (mode: PlannerRowMode) => void
  advisor: string | undefined
  setAdvisor: (value: string | undefined) => void
  advisorFocus: ReadonlySet<string> | null
  showDay: (date: string) => void
  anchorDate: string
  queryRange: { from: string; to: string }
  shiftAnchor: (days: number) => void
  setAnchorDate: (date: string) => void
  pendingMoves: ReadonlySet<string>
  extendBooking?: PlannerExtendHandler
  isLoading: boolean
  hasLoadError: boolean
  retryLoad: () => void
  bays: PlannerBayLike[]
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  bookings: PlannerBooking[]
  employeesAway: components['schemas']['PlannerEmployeeAwayDto'][]
  mechanicDays: components['schemas']['PlannerMechanicDayDto'][]
  onlineRequests: components['schemas']['PlannerOnlineRequestDto'][]
  unassignedOrders: PlannerUnassignedOrder[]
  unassignedTotal: number
  plannerTimezone: string
  subtitle: string
  weekDates: string[]
  daySlots: PlannerSlot[]
  dayHours: EffectiveHours | null
  showClosedDay: boolean
  createSheet: ReturnType<typeof usePlannerCreateSheet>
  drag: ReturnType<typeof usePlannerDragAndDrop>
  rescheduleNotice: ReturnType<typeof usePlannerRescheduleNotice>
}

function WorkshopPlannerPageSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  )
}

function WorkshopPlannerPageContent(props: WorkshopPlannerPageViewProps) {
  const {
    t,
    viewMode,
    setViewMode,
    rowMode,
    setRowMode,
    advisor,
    setAdvisor,
    advisorFocus,
    showDay,
    anchorDate,
    queryRange,
    shiftAnchor,
    setAnchorDate,
    pendingMoves,
    extendBooking,
    isLoading,
    hasLoadError,
    retryLoad,
    bays,
    openings,
    holidays,
    bookings,
    employeesAway,
    mechanicDays,
    onlineRequests,
    unassignedOrders,
    unassignedTotal,
    plannerTimezone,
    subtitle,
    weekDates,
    daySlots,
    dayHours,
    showClosedDay,
    createSheet,
    drag,
    rescheduleNotice,
  } = props
  const { setCreatePrefill, setCreateOpen } = createSheet
  const openCreate = useCallback(() => {
    setCreatePrefill(null)
    setCreateOpen(true)
  }, [setCreatePrefill, setCreateOpen])
  const visibleDates = visibleDatesFor(viewMode, anchorDate, weekDates)
  const away = usePlannerAway(bookings, employeesAway, visibleDates, plannerTimezone)
  const advisors = useServiceAdvisorOptions()
  const awayFocus = away.focusedIds
  const focusedOrderIds = useMemo(() => intersectFocus(advisorFocus, awayFocus), [advisorFocus, awayFocus])
  const search = usePlannerBookingSearch({ bookings, range: queryRange, anchorDate, timezone: plannerTimezone })

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-3"
        title={t('planner.page.title')}
        description={subtitle}
        actions={
          <>
            <PlannerBookingSearch search={search} timezone={plannerTimezone} />
            <PlannerDateNav
              anchorDate={anchorDate}
              viewMode={viewMode}
              timezone={plannerTimezone}
              shiftAnchor={shiftAnchor}
              setAnchorDate={setAnchorDate}
            />
            <PlannerViewToggle value={viewMode} onChange={setViewMode} />
            {viewMode === 'week' && <PlannerRowModeToggle value={rowMode} onChange={setRowMode} />}
            <PlannerAdvisorSelect options={advisors.options} value={advisor} onChange={setAdvisor} />
            <PlannerDayListLink viewMode={viewMode} date={anchorDate} />
            <WorkOrderCreateButton
              openCreate={openCreate}
              label={t('planner.page.createOrder')}
              className="max-md:min-h-11"
              showIcon={false}
            />
          </>
        }
      />

      {isLoading ? (
        <WorkshopPlannerPageSkeleton />
      ) : hasLoadError ? (
        <PlannerLoadError onRetry={retryLoad} />
      ) : bays.length === 0 ? (
        <PlannerEmptyState
          icon={<Wrench aria-hidden />}
          title={t('planner.page.noBaysTitle')}
          description={t('planner.page.noBaysDescription')}
          settingsAction={
            <PlannerGoToSettingsButton to="/settings/bays" />
          }
        />
      ) : (
        <>
          <PlannerClosedDayNotice show={showClosedDay} hours={dayHours} />
          <PlannerOverlapNotice
            bookings={bookings}
            viewMode={viewMode}
            timezone={plannerTimezone}
            onShowDay={showDay}
          />
          <PlannerUnassignedBar
            orders={unassignedOrders}
            total={unassignedTotal}
            timezone={plannerTimezone}
            serviceAdvisor={advisor}
            onSchedule={(order) => {
              setCreatePrefill({
                orderId: order.orderId,
                ...(order.scheduledStartAt ? { scheduledStartAt: order.scheduledStartAt } : {}),
                ...(order.scheduledEndAt ? { scheduledEndAt: order.scheduledEndAt } : {}),
              })
              setCreateOpen(true)
            }}
          />
          {advisorFocus && focusedOrderIds ? (
            <PlannerAdvisorStatus
              count={countFocusedBookings(bookings, focusedOrderIds, visibleDates, plannerTimezone)}
              missingLink={advisor === MY_ORDERS_ADVISOR_FILTER_VALUE && advisorFocus.size === 0}
              onReset={() => setAdvisor(undefined)}
            />
          ) : null}
          <PlannerHighlightContext.Provider value={search.highlighted}>
            <PlannerMechanicContext.Provider
              value={{ bookings, employeesAway, mechanicDays, timezone: plannerTimezone }}
            >
              <WorkshopPlannerBoard
                showDay={showDay}
                viewMode={viewMode}
                rowMode={rowMode}
                anchorDate={anchorDate}
                pendingMoves={pendingMoves}
                extendBooking={extendBooking}
                bays={bays}
                openings={openings}
                holidays={holidays}
                bookings={bookings}
                employeesAway={employeesAway}
                onlineRequests={onlineRequests}
                plannerTimezone={plannerTimezone}
                weekDates={weekDates}
                daySlots={daySlots}
                dayHours={dayHours}
                createSheet={createSheet}
                drag={drag}
                away={away}
                focusedOrderIds={focusedOrderIds}
              />
            </PlannerMechanicContext.Provider>
          </PlannerHighlightContext.Provider>
        </>
      )}
      <PlannerRescheduleNoticeDialog target={rescheduleNotice.target} onClose={rescheduleNotice.close} />

      <PlannerCreateUrlOpener
        setPrefill={createSheet.setCreatePrefill}
        setOpen={createSheet.setCreateOpen}
      />
      <PlannerCreateSheet
        open={createSheet.createOpen}
        onOpenChange={createSheet.setCreateOpen}
        prefill={createSheet.createPrefill}
        bays={bays}
        baysLoading={isLoading || hasLoadError}
        timezone={plannerTimezone}
        openings={openings}
        holidays={holidays}
      />
    </div>
  )
}

type WorkshopPlannerBoardProps = Pick<
  WorkshopPlannerPageViewProps,
  | 'viewMode'
  | 'rowMode'
  | 'showDay'
  | 'anchorDate'
  | 'pendingMoves'
  | 'extendBooking'
  | 'bays'
  | 'openings'
  | 'holidays'
  | 'bookings'
  | 'employeesAway'
  | 'onlineRequests'
  | 'plannerTimezone'
  | 'weekDates'
  | 'daySlots'
  | 'dayHours'
  | 'createSheet'
  | 'drag'
> & { away: ReturnType<typeof usePlannerAway>; focusedOrderIds: ReadonlySet<string> | null }

function PlannerBookingDragOverlay({
  drag,
  viewMode,
  anchorDate,
  timezone,
}: {
  drag: WorkshopPlannerPageViewProps['drag']
  viewMode: PlannerViewMode
  anchorDate: string
  timezone: string
}) {
  const overlayWeek = viewMode === 'week' ? { date: anchorDate, timezone } : undefined
  return (
    <DragOverlay dropAnimation={null}>
      {drag.activeBooking && (
        <PlannerBookingBlock
          booking={drag.activeBooking}
          isDragging
          targetLabel={drag.targetLabel}
          blockedLabel={drag.blockedLabel}
          timezone={timezone}
          week={overlayWeek}
        />
      )}
    </DragOverlay>
  )
}

function PlannerBoardProviders({
  pendingMoves,
  extendBooking,
  awayOrderIds,
  focusedOrderIds,
  children,
}: {
  pendingMoves: ReadonlySet<string>
  extendBooking?: PlannerExtendHandler
  awayOrderIds: ReadonlySet<string>
  focusedOrderIds: ReadonlySet<string> | null
  children: ReactNode
}) {
  return (
    <PlannerPendingMovesContext.Provider value={pendingMoves}>
      <PlannerExtendContext.Provider value={extendBooking}>
        <PlannerAwayOrdersContext.Provider value={awayOrderIds}>
          <PlannerAffectedFocusContext.Provider value={focusedOrderIds}>{children}</PlannerAffectedFocusContext.Provider>
        </PlannerAwayOrdersContext.Provider>
      </PlannerExtendContext.Provider>
    </PlannerPendingMovesContext.Provider>
  )
}

function visibleDatesFor(viewMode: PlannerViewMode, anchorDate: string, weekDates: string[]): string[] {
  return viewMode === 'day' ? [anchorDate] : weekDates
}

function WorkshopPlannerBoard({
  viewMode,
  rowMode,
  showDay,
  anchorDate,
  pendingMoves,
  extendBooking,
  bays,
  openings,
  holidays,
  bookings,
  employeesAway,
  onlineRequests,
  plannerTimezone,
  weekDates,
  daySlots,
  dayHours,
  createSheet,
  drag,
  away,
  focusedOrderIds,
}: WorkshopPlannerBoardProps) {
  return (
    <PlannerBoardProviders
      pendingMoves={pendingMoves}
      extendBooking={extendBooking}
      awayOrderIds={away.affectedDayKeys}
      focusedOrderIds={focusedOrderIds}
    >
      <div className="space-y-6">
      <PlannerOnlineRequestBar
        requests={onlineRequestsOutsideGrid(onlineRequests, bays, { viewMode, rowMode })}
        bays={bays}
        timezone={plannerTimezone}
      />
      <PlannerAwayBar
        days={away.awayDays}
        timezone={plannerTimezone}
        affectedCount={away.affectedIds.size}
        onlyAffected={away.onlyAffected}
        onToggleOnlyAffected={away.toggleOnlyAffected}
      />
      <DndContext
        sensors={drag.sensors}
        collisionDetection={plannerCollisionDetection}
        accessibility={{ announcements: drag.announcements }}
        onDragStart={drag.handleDragStart}
        onDragOver={drag.handleDragOver}
        onDragCancel={drag.handleDragCancel}
        onDragEnd={drag.handleDragEnd}
        autoScroll={{ threshold: { x: 0.1, y: 0.1 } }}
      >
        <PlannerModeGrid
          viewMode={viewMode}
          rowMode={rowMode}
          employeesAway={employeesAway}
          bays={bays}
          anchorDate={anchorDate}
          plannerTimezone={plannerTimezone}
          daySlots={daySlots}
          dayHours={dayHours}
          weekDates={weekDates}
          openings={openings}
          holidays={holidays}
          bookings={bookings}
          onlineRequests={onlineRequests}
          onDaySlotClick={createSheet.handleDaySlotClick}
          onWeekDayClick={createSheet.handleWeekDayClick}
          onShowDay={showDay}
        />

        <PlannerBookingDragOverlay drag={drag} viewMode={viewMode} anchorDate={anchorDate} timezone={plannerTimezone} />
      </DndContext>
      <PlannerMoveMechanicPrompt conflict={drag.moveConflict} performReschedule={drag.performReschedule} onClose={drag.clearMoveConflict} />
      <PlannerOutsideHoursDialog drag={drag} timezone={plannerTimezone} />
      </div>
    </PlannerBoardProviders>
  )
}

export default function WorkshopPlannerPage() {
  const page = useWorkshopPlannerPage()
  return (
    <PlannerRescheduleNoticeContext.Provider value={page.rescheduleNotice.open}>
      <PlannerMoveAppointmentProvider>
        <PlannerCancelAppointmentProvider>
          <WorkshopPlannerPageContent {...page} />
        </PlannerCancelAppointmentProvider>
      </PlannerMoveAppointmentProvider>
    </PlannerRescheduleNoticeContext.Provider>
  )
}
