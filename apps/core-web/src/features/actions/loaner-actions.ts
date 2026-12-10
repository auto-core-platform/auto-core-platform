import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Ban, CalendarPlus, CarFront, FileText, LogIn, LogOut, Printer, UserX } from 'lucide-react'
import { toast } from 'sonner'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'
import { can } from '@/access/access'
import type { PermissionId } from '@/access/permission-ids.generated'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** The query param the loaner page selects its fleet vehicle by. */
export const LOANER_VEHICLE_SEARCH_PARAM = 'vehicle'

export type LoanerBookingActionBooking = Pick<
  LoanerBooking,
  'id' | 'status' | 'plannedFrom' | 'plannedTo' | 'loanerVehicleId'
> & {
  customerLabel: string
}

/** Bookings of one loaner vehicle: all of them in the palette, one per row on the page. */
export type LoanerBookingsActionRecord = {
  /** The loaner vehicle id. */
  id: string
  bookings: LoanerBookingActionBooking[]
}

/** The fleet page: the add action needs no vehicle, booking needs the selected one. */
export type LoanerFleetActionRecord = {
  vehicle: { id: string } | null
}

/** Handlers of the loaner page. Without them (palette) an action opens the page with `?action=<id>`. */
export type LoanerPageHandlers = {
  addVehicle?: () => void
  book?: () => void
  handOver?: (bookingId: string) => void
  /** Returns false when it could not open the dialog in place, so the action falls back to the loaner page. */
  return?: (bookingId: string) => boolean | void
  extend?: (bookingId: string) => void
}

export type LoanerActionContext = {
  navigate: NavigateFunction
  /** Cancels through the same mutation as the page (toast and invalidation included). */
  cancelLoanerBooking?: (bookingId: string) => void | Promise<void>
  /** Marks a reservation as no-show through the same mutation as the page. */
  markLoanerNoShow?: (bookingId: string) => void | Promise<void>
  page?: LoanerPageHandlers
}

type BookingChild = EntityActionChild<LoanerBookingsActionRecord, LoanerActionContext>
export type LoanerBookingActionDefinition = EntityActionDefinition<LoanerBookingsActionRecord, LoanerActionContext>
export type LoanerFleetActionDefinition = EntityActionDefinition<LoanerFleetActionRecord, LoanerActionContext>

export function toLoanerBookingActionBooking(
  booking: Omit<LoanerBookingActionBooking, 'customerLabel'>,
  customerLabel: string,
): LoanerBookingActionBooking {
  return {
    id: booking.id,
    status: booking.status,
    plannedFrom: booking.plannedFrom,
    plannedTo: booking.plannedTo,
    loanerVehicleId: booking.loanerVehicleId,
    customerLabel,
  }
}

function loanerPagePath(params: Record<string, string>, actionId: string): string {
  const search = new URLSearchParams(params).toString()
  return buildActionDialogHref(APP_ROUTE_PATHS.workshopLoanerVehicles, actionId, search)
}

export function loanerBookingProtocolPath(bookingId: string): string {
  return APP_ROUTE_PATHS.workshopLoanerBookingPrint.replace(':id', bookingId)
}

/** The child id of an action for one booking, e.g. `loanerBooking.handOver.<booking>`. */
export function loanerBookingActionId(parentId: string, bookingId: string): string {
  return `${parentId}.${sanitizeActionIdSegment(bookingId)}`
}

export async function runCancelLoanerBooking(
  bookingId: string,
  cancel: (id: string) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  try {
    await cancel(bookingId)
    toast.success(t('loaner.toast.bookingCancelled'))
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, t('loaner.toast.cancelFailed')))
  }
}

export async function runMarkLoanerNoShow(
  bookingId: string,
  markNoShow: (id: string) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  try {
    await markNoShow(bookingId)
    toast.success(t('loaner.toast.noShowRecorded'))
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, t('loaner.toast.noShowFailed')))
  }
}

type BookingSpec = {
  id: string
  permission: PermissionId
  label: string
  icon: EntityActionDefinition<LoanerBookingsActionRecord, LoanerActionContext>['icon']
  kind: 'run' | 'navigate' | 'dialog'
  isAvailable: (booking: LoanerBookingActionBooking) => boolean
  runChild: (booking: LoanerBookingActionBooking, context: LoanerActionContext, childId: string) => void
  confirm?: (
    booking: LoanerBookingActionBooking,
    context: LoanerActionContext,
  ) =>
    | {
        title: string
        description: string
        confirmLabel: string
        cancelLabel: string
      }
    | undefined
}

function bookingAction(t: TFunction<'workshop'>, spec: BookingSpec): LoanerBookingActionDefinition {
  const children = (record: LoanerBookingsActionRecord, context: LoanerActionContext): BookingChild[] =>
    record.bookings.filter(spec.isAvailable).map((booking) => {
      const id = loanerBookingActionId(spec.id, booking.id)
      const child = {
        id,
        label: t('registryActions.loanerBookingOption', {
          customer: booking.customerLabel,
          from: formatDateTime(booking.plannedFrom),
          to: formatDateTime(booking.plannedTo),
        }),
        run: (_row: LoanerBookingsActionRecord, runContext: LoanerActionContext) =>
          spec.runChild(booking, runContext, id),
      }
      const confirm = spec.confirm?.(booking, context)
      return confirm ? { ...child, destructive: true as const, confirm: () => confirm } : child
    })

  return {
    id: spec.id,
    kind: spec.kind,
    label: spec.label,
    icon: spec.icon,
    isAllowed: (access) => can(access, spec.permission),
    isEnabled: (record) => record.bookings.some(spec.isAvailable),
    children,
    run: () => undefined,
  }
}

function openOnLoanerPage(booking: LoanerBookingActionBooking, context: LoanerActionContext, childId: string) {
  context.navigate(loanerPagePath({ [LOANER_VEHICLE_SEARCH_PARAM]: booking.loanerVehicleId }, childId))
}

/** Booking actions of the loaner page; the work order offers them for its own booking. */
export function createLoanerBookingActions(t: TFunction<'workshop'>): LoanerBookingActionDefinition[] {
  return [
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingHandOver,
      permission: 'loaner.booking.hand_over',
      kind: 'dialog',
      label: t('registryActions.loanerHandOver'),
      icon: LogOut,
      isAvailable: (booking) => booking.status === 'RESERVED',
      runChild: (booking, context, childId) => {
        if (context.page?.handOver) context.page.handOver(booking.id)
        else openOnLoanerPage(booking, context, childId)
      },
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingReturn,
      permission: 'loaner.booking.return',
      kind: 'dialog',
      label: t('registryActions.loanerReturn'),
      icon: LogIn,
      isAvailable: (booking) => booking.status === 'HANDED_OVER',
      runChild: (booking, context, childId) => {
        if (context.page?.return?.(booking.id) === false || !context.page?.return) {
          openOnLoanerPage(booking, context, childId)
        }
      },
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingExtend,
      permission: 'loaner.booking.update',
      kind: 'dialog',
      label: t('registryActions.loanerExtend'),
      icon: CalendarPlus,
      isAvailable: (booking) => booking.status === 'HANDED_OVER',
      runChild: (booking, context, childId) => {
        if (context.page?.extend) context.page.extend(booking.id)
        else openOnLoanerPage(booking, context, childId)
      },
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingProtocol,
      permission: 'loaner.booking.hand_over',
      kind: 'navigate',
      label: t('registryActions.loanerProtocol'),
      icon: FileText,
      isAvailable: (booking) => booking.status === 'HANDED_OVER' || booking.status === 'RETURNED',
      runChild: (booking, { navigate }) => navigate(loanerBookingProtocolPath(booking.id)),
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingNoShow,
      permission: 'loaner.booking.no_show',
      kind: 'run',
      label: t('registryActions.loanerNoShow'),
      icon: UserX,
      isAvailable: (booking) => booking.status === 'RESERVED',
      confirm: (booking, context) =>
        context.markLoanerNoShow
          ? {
              title: t('registryActions.loanerNoShowConfirmTitle'),
              description: t('registryActions.loanerNoShowConfirmDescription', { customer: booking.customerLabel }),
              confirmLabel: t('registryActions.loanerNoShowConfirm'),
              cancelLabel: t('registryActions.loanerNoShowKeep'),
            }
          : undefined,
      runChild: (booking, context, childId) => {
        if (context.markLoanerNoShow) void context.markLoanerNoShow(booking.id)
        else openOnLoanerPage(booking, context, childId)
      },
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingCancel,
      permission: 'loaner.booking.cancel',
      kind: 'run',
      label: t('registryActions.loanerCancel'),
      icon: Ban,
      isAvailable: (booking) => booking.status === 'RESERVED',
      confirm: (booking, context) =>
        context.cancelLoanerBooking
          ? {
              title: t('registryActions.loanerCancelConfirmTitle'),
              description: t('registryActions.loanerCancelConfirmDescription', { customer: booking.customerLabel }),
              confirmLabel: t('registryActions.loanerCancelConfirm'),
              cancelLabel: t('registryActions.loanerCancelKeep'),
            }
          : undefined,
      runChild: (booking, context, childId) => {
        if (context.cancelLoanerBooking) void context.cancelLoanerBooking(booking.id)
        else openOnLoanerPage(booking, context, childId)
      },
    }),
  ]
}

/** Fleet actions of the loaner page: a new loaner vehicle, a new booking for the selected one. */
export function createLoanerFleetActions(t: TFunction<'workshop'>): LoanerFleetActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.loanerVehicleAdd,
      kind: 'dialog',
      label: t('registryActions.loanerAddVehicle'),
      icon: CarFront,
      isAllowed: (access) => can(access, 'loaner.vehicle.create'),
      isEnabled: () => true,
      run: (_record, context) => {
        if (context.page?.addVehicle) context.page.addVehicle()
        else context.navigate(loanerPagePath({}, ENTITY_ACTION_IDS.loanerVehicleAdd))
      },
    },
    {
      id: ENTITY_ACTION_IDS.loanerVehicleBook,
      kind: 'dialog',
      label: t('registryActions.loanerBook'),
      icon: CalendarPlus,
      isAllowed: (access) => can(access, 'loaner.booking.create'),
      isEnabled: (record) => record.vehicle !== null,
      run: (record, context) => {
        if (context.page?.book) {
          context.page.book()
          return
        }
        if (!record.vehicle) return
        context.navigate(
          loanerPagePath({ [LOANER_VEHICLE_SEARCH_PARAM]: record.vehicle.id }, ENTITY_ACTION_IDS.loanerVehicleBook),
        )
      },
    },
  ]
}

/** The print button of the protocol page. */
export function createLoanerBookingPrintAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Pick<LoanerBooking, 'id'>, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.loanerBookingPrint,
    kind: 'run',
    label: t('registryActions.loanerPrint'),
    icon: Printer,
    isAllowed: (access) => can(access, 'loaner.booking.hand_over'),
    isEnabled: () => true,
    run: () => window.print(),
  }
}
