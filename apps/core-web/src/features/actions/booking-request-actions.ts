import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { CalendarCheck, CalendarClock, CalendarX, Lock } from 'lucide-react'

import { can } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ENTITY_ACTION_IDS, type EntityActionChild, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** One open request as the actions see it; the label names it in Cmd+K. */
export type BookingRequestActionItem = { id: string; label: string }

/** A decided request that still has personal data, so a Sperrvermerk can be set or lifted. */
export type BookingRequestHoldItem = BookingRequestActionItem & { hold: boolean }

export type BookingRequestsActionRecord = {
  id: string
  requests: BookingRequestActionItem[]
  decided?: BookingRequestHoldItem[]
}

/** Handlers of the page. Without them (palette) an action opens the page with `?action=<id>`. */
export type BookingRequestActionContext = {
  navigate: NavigateFunction
  page?: {
    accept: (requestId: string) => void
    reschedule: (requestId: string) => void
    reject: (requestId: string) => void
    setRetentionHold: (requestId: string, hold: boolean) => void
  }
}

export type BookingRequestActionDefinition = EntityActionDefinition<
  BookingRequestsActionRecord,
  BookingRequestActionContext
>
type Child = EntityActionChild<BookingRequestsActionRecord, BookingRequestActionContext>

/** The child id of an action for one request, e.g. `bookingRequest.accept.<request>`. */
export function bookingRequestActionId(parentId: string, requestId: string): string {
  return `${parentId}.${sanitizeActionIdSegment(requestId)}`
}

function decisionAction(
  t: TFunction<'workshop'>,
  spec: { id: string; label: string; icon: BookingRequestActionDefinition['icon']; open: 'accept' | 'reschedule' | 'reject' },
): BookingRequestActionDefinition {
  return {
    id: spec.id,
    kind: 'dialog',
    label: spec.label,
    icon: spec.icon,
    isAllowed: (access) => can(access, 'online_booking.request.decide'),
    isEnabled: (record) => record.requests.length > 0,
    children: (record): Child[] =>
      record.requests.map((request) => {
        const id = bookingRequestActionId(spec.id, request.id)
        return {
          id,
          label: t('registryActions.bookingRequestOption', { request: request.label }),
          run: (_record, context) => {
            if (context.page) context.page[spec.open](request.id)
            else context.navigate(buildActionDialogHref(APP_ROUTE_PATHS.workshopBookingRequests, id))
          },
        }
      }),
    run: () => undefined,
  }
}

function retentionHoldAction(t: TFunction<'workshop'>): BookingRequestActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.bookingRequestRetentionHold,
    kind: 'run',
    label: t('registryActions.bookingRequestRetentionHold'),
    icon: Lock,
    isAllowed: (access) => can(access, 'online_booking.request.decide'),
    isEnabled: (record) => (record.decided?.length ?? 0) > 0,
    children: (record): Child[] =>
      (record.decided ?? []).map((request) => {
        const id = bookingRequestActionId(ENTITY_ACTION_IDS.bookingRequestRetentionHold, request.id)
        return {
          id,
          label: t(request.hold ? 'registryActions.bookingRequestHoldLift' : 'registryActions.bookingRequestHoldSet', {
            request: request.label,
          }),
          run: (_record, context) => {
            if (context.page) context.page.setRetentionHold(request.id, !request.hold)
            else context.navigate(buildActionDialogHref(APP_ROUTE_PATHS.workshopBookingRequests, id, 'tab=done'))
          },
        }
      }),
    run: () => undefined,
  }
}

/** Accept, accept with another slot and reject of the request list. All open the confirming dialog of the page: the server decides. */
export function createBookingRequestActions(t: TFunction<'workshop'>): BookingRequestActionDefinition[] {
  return [
    decisionAction(t, {
      id: ENTITY_ACTION_IDS.bookingRequestAccept,
      label: t('registryActions.bookingRequestAccept'),
      icon: CalendarCheck,
      open: 'accept',
    }),
    decisionAction(t, {
      id: ENTITY_ACTION_IDS.bookingRequestReschedule,
      label: t('registryActions.bookingRequestReschedule'),
      icon: CalendarClock,
      open: 'reschedule',
    }),
    decisionAction(t, {
      id: ENTITY_ACTION_IDS.bookingRequestReject,
      label: t('registryActions.bookingRequestReject'),
      icon: CalendarX,
      open: 'reject',
    }),
    retentionHoldAction(t),
  ]
}
