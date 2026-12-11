import type { Announcements, UniqueIdentifier } from '@dnd-kit/core'
import type { TFunction } from 'i18next'
import type { PlannerBooking } from '@/api/workshop'
import { formatDateLabel, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import type { components } from '@/api/generated/openapi'
import { resolvePlannerDragReschedule } from './planner-drag-reschedule'

type WorkshopOpeningHour = components['schemas']['WorkshopOpeningHourDto']
type PlannerHoliday = components['schemas']['PlannerHolidayDto']

interface PlannerAnnouncementParams {
  bookings: PlannerBooking[]
  bays: Array<{ id: string; name: string }>
  openings: WorkshopOpeningHour[]
  holidays: PlannerHoliday[]
  timezone: string
  t: TFunction<'workshop'>
}

/** Screen-reader texts for planner drags: order number, bay, date and time instead of dnd-kit's raw ids. */
export function createPlannerDragAnnouncements(params: PlannerAnnouncementParams): Announcements {
  const { bookings, bays, openings, holidays, timezone, t } = params
  const findBooking = (active: { id: UniqueIdentifier; data: { current?: { orderId?: unknown } } }) => {
    const orderId = String(active.data.current?.orderId ?? active.id)
    return bookings.find((row) => row.orderId === orderId)
  }
  const orderLabel = (active: Parameters<typeof findBooking>[0]) =>
    findBooking(active)?.orderNumber ?? t('planner.page.dragA11y.orderFallback')
  const targetLabel = (active: Parameters<typeof findBooking>[0], overId: UniqueIdentifier) => {
    const booking = findBooking(active)
    const request = booking
      ? resolvePlannerDragReschedule(booking, String(overId), openings, holidays, timezone)
      : null
    if (!request) return null
    const start = new Date(request.startIso)
    const bay = bays.find((row) => row.id === request.bayId)?.name
    const when = `${formatDateLabel(formatLocalDateInZone(start, timezone), timezone)} ${formatTimeInZone(request.startIso, timezone)}`
    return bay ? `${bay}, ${when}` : when
  }

  return {
    onDragStart: ({ active }) => t('planner.page.dragA11y.pickedUp', { order: orderLabel(active) }),
    onDragOver: ({ active, over }) => {
      const target = over ? targetLabel(active, over.id) : null
      return target
        ? t('planner.page.dragA11y.overTarget', { order: orderLabel(active), target })
        : t('planner.page.dragA11y.notOverTarget', { order: orderLabel(active) })
    },
    onDragEnd: ({ active, over }) => {
      const target = over ? targetLabel(active, over.id) : null
      return target
        ? t('planner.page.dragA11y.droppedOn', { order: orderLabel(active), target })
        : t('planner.page.dragA11y.droppedOutside', { order: orderLabel(active) })
    },
    onDragCancel: ({ active }) => t('planner.page.dragA11y.cancelled', { order: orderLabel(active) }),
  }
}
