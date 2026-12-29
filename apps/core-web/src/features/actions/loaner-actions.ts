import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Ban, CalendarPlus, CarFront, ClipboardPen, FileText, History, Link2, LogIn, LogOut, Pencil, Phone, Power, Printer, RotateCcw, Trash2, UserX, Wrench, ReceiptText } from 'lucide-react'
import { toast } from 'sonner'

import { fetchLoanerProtocolPdf, type LoanerProtocolPhase } from '@/api/loaner-protocol'
import type { LoanerBooking, LoanerVehicle } from '@/api/loaner-vehicles'
import { triggerBlobDownload } from '@/lib/download'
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
  /** Status of the loaner vehicle when known (the page); a car in preparation cannot be handed over yet. */
  vehicleStatus?: LoanerVehicle['status']
}

/** Bookings of one loaner vehicle: all of them in the palette, one per row on the page. */
export type LoanerBookingsActionRecord = {
  /** The loaner vehicle id. */
  id: string
  bookings: LoanerBookingActionBooking[]
}

/** The fleet page: the add action needs no vehicle, booking needs the selected one. */
export type LoanerFleetActionRecord = {
  /** Status and active flag gate the maintenance, retire and remove actions; without them only id-based actions apply. */
  vehicle: {
    id: string
    displayName?: string
    status?: LoanerVehicle['status']
    active?: boolean
  } | null
}

/** Handlers of the loaner page. Without them (palette) an action opens the page with `?action=<id>`. */
export type LoanerPageHandlers = {
  addVehicle?: () => void
  book?: () => void
  /** Opens the dialog of the fleet vehicle action (edit, maintenance, retire, remove) for that vehicle. */
  openVehicleDialog?: (mode: LoanerVehicleDialogMode, vehicleId: string) => void
  handOver?: (bookingId: string) => void
  /** Returns false when it could not open the dialog in place, so the action falls back to the loaner page. */
  return?: (bookingId: string) => boolean | void
  extend?: (bookingId: string) => void
  /** Opens the order dialog of a car that is out. */
  linkOrder?: (bookingId: string) => void
  /** Opens the booking dialog for a reserved booking. */
  edit?: (bookingId: string) => void
  /** Opens the dialog that records a call to the customer. */
  contact?: (bookingId: string) => void
}

export type LoanerVehicleDialogMode = 'edit' | 'maintenance' | 'retire' | 'remove' | 'correctReturn' | 'addCharges'

export type LoanerActionContext = {
  navigate: NavigateFunction
  /** Puts a vehicle back to bookable through the same mutation as the page (toast and invalidation included). */
  makeLoanerVehicleAvailable?: (vehicleId: string) => void | Promise<void>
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
  booking: Omit<LoanerBookingActionBooking, 'customerLabel' | 'vehicleStatus'> & {
    /** The work order's loaner summary names the vehicle status under this key. */
    loanerVehicleStatus?: LoanerVehicle['status']
  },
  customerLabel: string,
): LoanerBookingActionBooking {
  return {
    vehicleStatus: booking.loanerVehicleStatus,
    id: booking.id,
    status: booking.status,
    plannedFrom: booking.plannedFrom,
    plannedTo: booking.plannedTo,
    loanerVehicleId: booking.loanerVehicleId,
    customerLabel,
  }
}

/** A reservation can be a no-show once its planned pickup has passed (same rule as the "not picked up" list). */
export function isLoanerPickupDue(plannedFrom: string, now: number = Date.now()): boolean {
  return new Date(plannedFrom).getTime() < now
}

function loanerPagePath(params: Record<string, string>, actionId: string): string {
  const search = new URLSearchParams(params).toString()
  return buildActionDialogHref(APP_ROUTE_PATHS.workshopLoanerVehicles, actionId, search)
}

export function loanerBookingProtocolPath(bookingId: string): string {
  return APP_ROUTE_PATHS.workshopLoanerBookingPrint.replace(':id', bookingId)
}

/** The "who had the car" search, with the vehicle preselected when one is given. */
function loanerWhoHadPath(vehicleId: string | undefined): string {
  const search = vehicleId ? `?${new URLSearchParams({ [LOANER_VEHICLE_SEARCH_PARAM]: vehicleId })}` : ''
  return `${APP_ROUTE_PATHS.workshopLoanerWhoHad}${search}`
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

export async function runMakeLoanerVehicleAvailable(
  vehicleId: string,
  update: (input: { id: string; data: { status: 'AVAILABLE'; active: true } }) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  try {
    await update({ id: vehicleId, data: { status: 'AVAILABLE', active: true } })
    toast.success(t('loaner.toast.vehicleAvailable'))
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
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
      isAvailable: (booking) => booking.status === 'RESERVED' && booking.vehicleStatus !== 'PREPARATION',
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
      id: ENTITY_ACTION_IDS.loanerBookingLinkOrder,
      permission: 'loaner.booking.update',
      kind: 'dialog',
      label: t('registryActions.loanerLinkOrder'),
      icon: Link2,
      isAvailable: (booking) => booking.status === 'HANDED_OVER',
      runChild: (booking, context, childId) => {
        if (context.page?.linkOrder) context.page.linkOrder(booking.id)
        else openOnLoanerPage(booking, context, childId)
      },
    }),
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingEdit,
      permission: 'loaner.booking.update',
      kind: 'dialog',
      label: t('registryActions.loanerEditBooking'),
      icon: Pencil,
      isAvailable: (booking) => booking.status === 'RESERVED',
      runChild: (booking, context, childId) => {
        if (context.page?.edit) context.page.edit(booking.id)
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
      isAvailable: (booking) => booking.status === 'RESERVED' && isLoanerPickupDue(booking.plannedFrom),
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
    bookingAction(t, {
      id: ENTITY_ACTION_IDS.loanerBookingContact,
      permission: 'loaner.booking.update',
      kind: 'dialog',
      label: t('registryActions.loanerContact'),
      icon: Phone,
      isAvailable: (booking) => booking.status === 'RESERVED' || booking.status === 'HANDED_OVER',
      runChild: (booking, context, childId) => {
        if (context.page?.contact) context.page.contact(booking.id)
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
      // Maintenance, retired and inactive vehicles are not bookable (the API answers LOANER_FLEET_NOT_BOOKABLE).
      isEnabled: (record) =>
        record.vehicle !== null &&
        record.vehicle.active !== false &&
        record.vehicle.status !== 'MAINTENANCE' &&
        record.vehicle.status !== 'RETIRED',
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
    {
      id: ENTITY_ACTION_IDS.loanerVehicleWhoHad,
      kind: 'navigate',
      label: t('registryActions.loanerWhoHad'),
      icon: History,
      isAllowed: (access) => can(access, 'loaner.booking.read'),
      isEnabled: () => true,
      run: (record, context) => context.navigate(loanerWhoHadPath(record.vehicle?.id)),
    },
    ...createLoanerVehicleManageActions(t),
  ]
}

type VehicleDialogSpec = {
  id: string
  mode: LoanerVehicleDialogMode
  label: string
  icon: LoanerFleetActionDefinition['icon']
  permission: 'loaner.vehicle.update' | 'loaner.vehicle.delete' | 'loaner.booking.return'
  isAvailable: (vehicle: NonNullable<LoanerFleetActionRecord['vehicle']>) => boolean
}

function vehicleDialogAction(spec: VehicleDialogSpec): LoanerFleetActionDefinition {
  return {
    id: spec.id,
    kind: 'dialog',
    label: spec.label,
    icon: spec.icon,
    isAllowed: (access) => can(access, spec.permission),
    isEnabled: (record) => record.vehicle !== null && spec.isAvailable(record.vehicle),
    run: (record, context) => {
      if (!record.vehicle) return
      if (context.page?.openVehicleDialog) {
        context.page.openVehicleDialog(spec.mode, record.vehicle.id)
        return
      }
      context.navigate(loanerPagePath({ [LOANER_VEHICLE_SEARCH_PARAM]: record.vehicle.id }, spec.id))
    },
  }
}

/** Fleet maintenance of one loaner vehicle: edit, workshop/retire status, put back, remove. */
function createLoanerVehicleManageActions(t: TFunction<'workshop'>): LoanerFleetActionDefinition[] {
  const bookable = (vehicle: { status?: LoanerVehicle['status']; active?: boolean }) =>
    vehicle.active !== false && vehicle.status === 'AVAILABLE'
  return [
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleEdit,
      mode: 'edit',
      label: t('registryActions.loanerEditVehicle'),
      icon: Pencil,
      permission: 'loaner.vehicle.update',
      isAvailable: () => true,
    }),
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleCorrectReturn,
      mode: 'correctReturn',
      label: t('registryActions.loanerCorrectReturn'),
      icon: ClipboardPen,
      permission: 'loaner.booking.return',
      isAvailable: () => true,
    }),
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleAddCharges,
      mode: 'addCharges',
      label: t('registryActions.loanerAddCharges'),
      icon: ReceiptText,
      permission: 'loaner.booking.return',
      isAvailable: () => true,
    }),
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleMaintenance,
      mode: 'maintenance',
      label: t('registryActions.loanerMaintenance'),
      icon: Wrench,
      permission: 'loaner.vehicle.update',
      isAvailable: bookable,
    }),
    {
      id: ENTITY_ACTION_IDS.loanerVehicleAvailable,
      kind: 'run',
      label: t('registryActions.loanerAvailable'),
      icon: RotateCcw,
      isAllowed: (access) => can(access, 'loaner.vehicle.update'),
      isEnabled: (record) =>
        record.vehicle !== null &&
        (record.vehicle.status === 'MAINTENANCE' ||
          record.vehicle.status === 'PREPARATION' ||
          record.vehicle.status === 'RETIRED' ||
          record.vehicle.active === false),
      run: (record, context) => {
        if (!record.vehicle) return
        if (context.makeLoanerVehicleAvailable) return context.makeLoanerVehicleAvailable(record.vehicle.id)
        context.navigate(
          loanerPagePath({ [LOANER_VEHICLE_SEARCH_PARAM]: record.vehicle.id }, ENTITY_ACTION_IDS.loanerVehicleAvailable),
        )
      },
    },
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleRetire,
      mode: 'retire',
      label: t('registryActions.loanerRetire'),
      icon: Power,
      permission: 'loaner.vehicle.update',
      isAvailable: (vehicle) => vehicle.status !== 'RETIRED' && vehicle.status !== 'ON_LOAN' && vehicle.active !== false,
    }),
    vehicleDialogAction({
      id: ENTITY_ACTION_IDS.loanerVehicleRemove,
      mode: 'remove',
      label: t('registryActions.loanerRemove'),
      icon: Trash2,
      permission: 'loaner.vehicle.delete',
      isAvailable: (vehicle) => vehicle.status !== 'ON_LOAN',
    }),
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

/** A booking with the phases signed on the device. */
export type LoanerProtocolPdfRecord = { id: string; signedPhases: LoanerProtocolPhase[] }

/** Downloads of the signed protocols (AUT-3992): the page buttons and Cmd+K run the same actions. */
export function createLoanerProtocolPdfActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<LoanerProtocolPdfRecord, Record<string, never>>[] {
  const phases = [
    ['HANDOVER', ENTITY_ACTION_IDS.loanerProtocolPdfHandover],
    ['RETURN', ENTITY_ACTION_IDS.loanerProtocolPdfReturn],
  ] as const
  return phases.map(([phase, id]) => ({
    id,
    kind: 'run',
    label: t(`loanerProtocol.pdfButton.${phase}`),
    icon: FileText,
    // The PDF names the drivers (AUT-3990).
    isAllowed: (access) => can(access, 'loaner.booking.update'),
    isEnabled: (record) => record.signedPhases.includes(phase),
    run: async (record) => {
      try {
        triggerBlobDownload(await fetchLoanerProtocolPdf(record.id, phase), `loaner-${phase.toLowerCase()}.pdf`)
      } catch (error) {
        toast.error(getErrorMessage(error, t('loanerProtocol.pdfFailed')))
      }
    },
  }))
}
