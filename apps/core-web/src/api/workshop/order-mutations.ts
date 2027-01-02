import { loanerKeys } from '../loaner-keys'
import type { components } from '../generated/openapi'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { getErrorCode } from '@/lib/error-utils'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'
import { fetchWithAuth } from '../client'
import type { CreateWorkshopOrderPayload, WorkshopOrder } from '../types'
import { VEHICLE_NOTICES_QUERY_ROOT } from '../vehicle-notice-query-root'
import { vehicleKeys } from '../vehicles'
import { workshopKeys } from './keys'
import { normalizeOrder } from './normalize-order'
import { WORKSHOP_API, parseErrorResponse } from './request'
import { withBringQuestions } from '@/features/workshop/bring-time/bring-questions'
import { withCreditLimitReason } from '@/features/workshop/credit-limit'

/**
 * A booked or cancelled order changes the stand of a warranty-due case (AUT-3663). The infinite list never refetches by
 * itself (ADR-0035), so its cached pages are dropped and the next visit loads them anew. A list on screen is only
 * marked outdated. The key is the root of `vehicleGewaehrleistungKeys`, spelled out: importing `../vehicle-stock` here
 * would pull it into the startup bundle.
 */
export function dropGewaehrleistungDueLists(queryClient: QueryClient): void {
  const queryKey = ['vehicle-gewaehrleistung']
  queryClient.removeQueries({ queryKey, type: 'inactive' })
  void queryClient.invalidateQueries({ queryKey })
}

/**
 * AUT-4198: a cancelled, stopped or moved order changes "Zurück ins Regal". The key is the root of `tyrePrepareKeys`,
 * spelled out: importing `../tyre-prepare` here would add startup chunks.
 */
function refreshTyrePrepare(queryClient: QueryClient): void {
  const queryKey = ['tyre-prepare']
  void queryClient.invalidateQueries({ queryKey })
}

/**
 * AUT-4465: accepting an appointment answers with the same order. The check-in page reads the stored detail, which
 * stays fresh for a while, so it takes the new plain values at once. The answer has fewer fields than the detail
 * (tracked hours, approval limit check): nested values wait for the reload.
 */
function updateStoredOrderDetail(queryClient: QueryClient, order: WorkshopOrder) {
  const queryKey = workshopKeys.order(order.id)
  const plain = Object.entries(order).filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
  queryClient.setQueryData<WorkshopOrder>(queryKey, (cached) => cached && { ...cached, ...Object.fromEntries(plain) })
  void queryClient.invalidateQueries({ queryKey })
}

export const useCreateWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CreateWorkshopOrderPayload) => {
      // AUT-4907: a given reason stays when the step is sent again for another question.
      const held = {}
      return withBringQuestions((answer) =>
        withCreditLimitReason(async (credit) => {
          const response = await fetchWithAuth(`${WORKSHOP_API}/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, ...answer, ...credit }),
          })
          if (!response.ok) throw await parseErrorResponse(response, 'Failed to create workshop order')
          return normalizeOrder(await response.json())
        }, held),
      )
    },
    onSuccess: (order) => {
      updateStoredOrderDetail(queryClient, order)
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      // The infinite list never refetches by itself: invalidation offers "Liste aktualisieren" (ADR-0035 §7).
      queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // AUT-3662: the due list shows the open §57a order of a vehicle.
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      dropGewaehrleistungDueLists(queryClient)
      // The new reading is now the last known one for this vehicle.
      if (order.vehicle_id) queryClient.invalidateQueries({ queryKey: workshopKeys.lastOdometer(order.vehicle_id) })
    },
  })
}

/** AUT-4906: lists and counts filtered by the service advisor; the infinite list only offers "Liste aktualisieren". */
function refreshAdvisorLists(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCappedCounts() })
}

/** Someone else changed the appointment: show the current one at once (AUT-4121). */
function refreshAfterScheduleConflict(queryClient: QueryClient, error: unknown) {
  if (getErrorCode(error) !== 'WORKSHOP_SCHEDULE_CHANGED') return
  queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  return queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
}

export const useUpdateWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'update'],
    mutationFn: ({
      id,
      notes,
      reportedIssue,
      bayId,
      mechanicId,
      scheduledStartAt,
      scheduledEndAt,
      billToCustomerId,
      pickupPromisedAt,
      expectedBayId,
      expectedScheduledStartAt,
      expectedScheduledEndAt,
      expectedPickupPromisedAt,
      ...intakeValues
    }: {
      id: string
      /** The appointment the caller saw (AUT-4121); the move answers 409 when it changed. */
      expectedBayId?: string
      expectedScheduledStartAt?: string | null
      expectedScheduledEndAt?: string | null
      notes?: string
      reportedIssue?: string
      /** Pickup promised to the customer (ISO); null clears it. */
      pickupPromisedAt?: string | null
      /** AUT-4018: the promise the editor started from; a different stored one is refused with 409. */
      expectedPickupPromisedAt?: string | null
      bayId?: string
      mechanicId?: string | null
      /** AUT-4906: null removes the service advisor; the expected one is what the user saw (409 when it changed). */
      serviceAdvisorId?: string | null
      expectedServiceAdvisorId?: string | null
      scheduledStartAt?: string
      scheduledEndAt?: string
      /** AUT-4030: corrects customer or vehicle; refused once signed, sent or invoiced. */
      customerId?: string
      vehicleId?: string
      confirmedOpenOrderIds?: string[]
      /** The payer; null clears it. Refused once the order is invoiced. */
      billToCustomerId?: string | null
      /** AUT-4624: exception for a blocked new payer. */
      overrideCustomerBlock?: boolean
      blockOverrideReason?: string
      /** AUT-4588: who approves, the other contact and the payer's order number. */
      approverKind?: 'CUSTOMER' | 'PAYER' | 'CONTACT'
      approverCustomerId?: string
      payerOrderNumber?: string | null
      /** Values taken at intake (AUT-3909); null removes the phone number or the approval limit. */
      /** AUT-4284: only the changed custom field keys, with the values the editor started from. */
      custom_fields?: Record<string, unknown>
      expectedCustomFields?: Record<string, unknown>
      callbackPhone?: string | null
      approvalLimitCents?: number | null
      odometer?: number
      fuelLevel?: number
      /** AUT-4041: null removes the key tag. */
      keyTag?: string | null
      confirmLowerOdometer?: boolean
      bringAt?: string | null
      customerWaits?: boolean
      keyDrop?: boolean
      /** Undo of a move: the bring time from before, stored as it was. */
      restoreBringAt?: string | null
      restoreBringManual?: boolean
      /** Undo of a move whose earlier start has passed meanwhile. */
      allowPastStart?: boolean
    }) => {
      const held = {}
      return withBringQuestions((answer) =>
        withCreditLimitReason(async (credit) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notes,
          reportedIssue,
          bayId,
          mechanicId,
          scheduledStartAt,
          scheduledEndAt,
          billToCustomerId,
          pickupPromisedAt,
          expectedBayId,
          expectedScheduledStartAt,
          expectedScheduledEndAt,
          expectedPickupPromisedAt,
          ...intakeValues,
          ...answer,
          ...credit,
        }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop order')
      }
      const json = await response.json()
      return normalizeOrder(json)
        }, held),
      )
    },
    onSuccess: (order, { serviceAdvisorId }) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      if (serviceAdvisorId !== undefined) refreshAdvisorLists(queryClient)
      // The user may be back on the board before the save answers.
      void queryClient.invalidateQueries({ queryKey: workshopKeys.boardActive() })
      queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
      // The intake history lives under the detail key, and a corrected odometer is the new last known one.
      queryClient.invalidateQueries({ queryKey: workshopKeys.intakeChanges(order.id) })
      if (order.vehicle_id) queryClient.invalidateQueries({ queryKey: workshopKeys.lastOdometer(order.vehicle_id) })
      // A moved appointment changes the stand of a warranty-due case.
      dropGewaehrleistungDueLists(queryClient)
      refreshTyrePrepare(queryClient)
      // Awaited: the planner sends the appointment it shows with the next move (AUT-4121).
      return queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
    },
    // A refused save means the page shows an outdated order.
    onError: (error, { id }) => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.order(id) })
      return refreshAfterScheduleConflict(queryClient, error)
    },
  })
}

type BulkServiceAdvisorInput = components['schemas']['BulkServiceAdvisorDto']
export type BulkServiceAdvisorResult = components['schemas']['BulkServiceAdvisorResponseDto']

/** AUT-4906: hands the selected orders over to one service advisor. Refused orders come back in `failed`, the others are changed. */
export function useBulkServiceAdvisor() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'bulk-service-advisor'],
    mutationFn: async (input: BulkServiceAdvisorInput): Promise<BulkServiceAdvisorResult> => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/service-advisor/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to change the service advisor')
      return response.json()
    },
    // Also after an error: a lost answer may have changed orders.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.details() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      refreshAdvisorLists(queryClient)
    },
  })
}

type UpdateWorkshopOrderNotesVariables = {
  id: string
  notes?: string
  /** AUT-3207: note to the workshop. */
  workshopNote?: string
  expectedWorkshopNote?: string
  reportedIssue?: string
  /** AUT-1938: null clears the priority. */
  priority?: WorkshopOrder['priority']
  /** AUT-4018: the value the edit started from, per sent field. */
  expectedNotes?: string
  expectedReportedIssue?: string
  expectedPriority?: WorkshopOrder['priority']
  /** A pickup time chosen in the conflict dialog. */
  pickupPromisedAt?: string | null
  expectedPickupPromisedAt?: string | null
}

// Internal notes and the reported issue are stored verbatim (no shared resource, numbering or price), so unlike the
// bay / mechanic / schedule patches of useUpdateWorkshopOrder they are optimistic (ADR-0036 R1). A separate hook,
// because the helper serialises one mutationKey and planner reschedules of different orders must stay parallel.
const updateWorkshopOrderNotesOptimistic = optimisticMutationOptions<WorkshopOrder, UpdateWorkshopOrderNotesVariables>({
  queryKey: (variables) => workshopKeys.detail(variables.id),
  mutationKey: [...workshopKeys.all, 'order-notes'],
  entityId: (variables) => variables.id,
  apply: (order, { notes, workshopNote, reportedIssue, priority }) => ({
    ...order,
    ...(notes !== undefined && { notes }),
    ...(workshopNote !== undefined && { workshop_note: workshopNote }),
    ...(reportedIssue !== undefined && { reportedIssue }),
    ...(priority !== undefined && { priority }),
  }),
  revert: (order, { notes, workshopNote, reportedIssue, priority }, snapshot) => ({
    ...order,
    ...(notes !== undefined && { notes: snapshot.notes }),
    ...(workshopNote !== undefined && { workshop_note: snapshot.workshop_note }),
    ...(reportedIssue !== undefined && { reportedIssue: snapshot.reportedIssue }),
    ...(priority !== undefined && { priority: snapshot.priority }),
  }),
})

export const useUpdateWorkshopOrderNotes = () => {
  const queryClient = useQueryClient()
  return useMutation({
    ...updateWorkshopOrderNotesOptimistic,
    mutationFn: async ({ id, ...patch }: UpdateWorkshopOrderNotesVariables) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to update workshop order')
      }
      return normalizeOrder(await response.json())
    },
    // The helper reconciles the text on settle; only the committed version is merged here, which the notes Undo compares.
    onSuccess: (order) => {
      queryClient.setQueryData(workshopKeys.order(order.id), (cached: WorkshopOrder | undefined) =>
        cached && { ...cached, updatedAt: order.updatedAt },
      )
    },
  })
}

export interface CancelWorkshopOrderReturnLocation {
  id: string
  code: string
  name: string
}

export interface CancelWorkshopOrderPreviewItem {
  reservationId: string
  lineItemId: string
  itemNo: string | null
  description: string
  quantity: number
  unit: string | null
  originLocation: CancelWorkshopOrderReturnLocation | null
  defaultLocation: CancelWorkshopOrderReturnLocation | null
  resolvedLocation: CancelWorkshopOrderReturnLocation | null
  resolutionSource: 'origin' | 'default' | 'none'
}

/** An issued part. `BEFORE_CUTOVER`: imported without a booking; `MISSING`: its booking is gone, so it cannot be returned. */
export type CancelWorkshopOrderPreviewIssuedItem = CancelWorkshopOrderPreviewItem & {
  issueSource: 'LEDGER' | 'BEFORE_CUTOVER' | 'MISSING'
}

/** What happens to an issued part (AUT-4826): it goes to a bin, or it stays issued. `quantity` is the one the user saw. */
export type CancelWorkshopOrderIssuedReturn = { reservationId: string; quantity: number } & (
  | { locationId: string }
  | { staysIssued: true }
)

export type CancelReason = components['schemas']['CancelWorkshopOrderDto']['reason']

export type CancelWorkshopOrderLosses = Pick<
  components['schemas']['CancelWorkshopOrderPreviewResponseDto'],
  'appointment' | 'estimates' | 'reservedParts'
>

export type ReopenConflicts = components['schemas']['ReopenWorkshopOrderConflictsDto']

export interface CancelWorkshopOrderPreviewResponse extends Partial<CancelWorkshopOrderLosses> {
  stagedParts: CancelWorkshopOrderPreviewItem[]
  issuedParts?: CancelWorkshopOrderPreviewIssuedItem[]
  /** `email: null`: no confirmed address, the customer has to be called (AUT-4148). */
  customerNotice?: { email: string | null } | null
  trackedMinutes?: number
  suggestedHourlyRate?: number | null
}

export type AbortWorkshopOrderInput = components['schemas']['AbortWorkshopOrderDto'] & { id: string }

export type CancelWorkshopOrderInput = {
  id: string
  reason: CancelReason
  note?: string
  returnLocationId?: string
  returnLocations?: Array<{ reservationId: string; locationId: string }>
  issuedReturns?: CancelWorkshopOrderIssuedReturn[]
  notifyCustomer?: boolean
  customerMessage?: string
}

export const useWorkshopOrderCancelPreview = (orderId: string, enabled: boolean) =>
  useQuery<CancelWorkshopOrderPreviewResponse>({
    queryKey: workshopKeys.cancelPreview(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/cancel-preview`)
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load staged parts for cancellation')
      return response.json()
    },
    enabled: Boolean(orderId) && enabled,
    // Who gets the cancellation email depends on the clock and the order: never reuse an earlier answer.
    gcTime: 0,
  })

/** Cancelling or stopping releases the planned campaign and recall notices of the order. */
function applyClosedOrder(queryClient: QueryClient, order: WorkshopOrder) {
  queryClient.invalidateQueries({ queryKey: VEHICLE_NOTICES_QUERY_ROOT })
  queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
  queryClient.setQueryData(workshopKeys.order(order.id), order)
  // AUT-4148: the freed (or taken back) bay window shows in the planner at once.
  queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
  queryClient.invalidateQueries({ queryKey: workshopKeys.capacityAll() })
  // Its parts leave the pick list, or come back to it.
  queryClient.invalidateQueries({ queryKey: workshopKeys.pickList() })
  queryClient.invalidateQueries({ queryKey: workshopKeys.partRequests() })
  refreshTyrePrepare(queryClient)
  dropGewaehrleistungDueLists(queryClient)
}

/** Cancels an order before work starts (SCHEDULED/INTAKE). The server enforces the same rules and permissions. */
export const useCancelWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'cancel'],
    mutationFn: async (input: CancelWorkshopOrderInput) => {
      const body = JSON.stringify({
        reason: input.reason,
        ...(input.note ? { note: input.note } : {}),
        ...(input.returnLocationId ? { returnLocationId: input.returnLocationId } : {}),
        ...(input.returnLocations?.length ? { returnLocations: input.returnLocations } : {}),
        ...(input.issuedReturns?.length ? { issuedReturns: input.issuedReturns } : {}),
        ...(input.notifyCustomer ? { notifyCustomer: true, customerMessage: input.customerMessage } : {}),
      })
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${input.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to cancel workshop order')
      return normalizeOrder(await response.json())
    },
    onSuccess: (order) => applyClosedOrder(queryClient, order),
  })
}

/** AUT-4028 "Storno aufheben": the answer names what could not be restored. */
export const useReopenCancelledOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'reopen-cancelled'],
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}/reopen-cancelled`, { method: 'POST' })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to reopen workshop order')
      const json = (await response.json()) as { order: unknown; conflicts: ReopenConflicts }
      return { order: normalizeOrder(json.order as Parameters<typeof normalizeOrder>[0]), conflicts: json.conflicts }
    },
    onSuccess: ({ order }) => applyClosedOrder(queryClient, order),
  })
}

/** AUT-3202: ends a started order with a reason, billing nothing or the clocked time. */
export const useAbortWorkshopOrder = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'abort'],
    mutationFn: async ({ id, ...body }: AbortWorkshopOrderInput) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}/abort`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to stop workshop order')
      return normalizeOrder(await response.json())
    },
    onSuccess: (order) => applyClosedOrder(queryClient, order),
  })
}

export const useUndoWorkshopOrderNotes = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop', 'order', 'notes', 'undo'],
    mutationFn: async ({
      id,
      previousNotes,
      expectedUpdatedAt,
    }: {
      id: string
      previousNotes: string | null
      expectedUpdatedAt: string
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${id}/notes/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previousNotes, expectedUpdatedAt }),
      })
      if (!response.ok) {
        throw await parseErrorResponse(response, 'Failed to undo workshop order notes')
      }
      const json = await response.json()
      return normalizeOrder(json)
    },
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      queryClient.setQueryData(workshopKeys.order(order.id), order)
    },
  })
}
