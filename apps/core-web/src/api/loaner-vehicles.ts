import { fetchJsonWithAuth } from "./api-error";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

const LOANER_VEHICLES_API = '/api/workshop/loaner-vehicles'
export const LOANER_BOOKINGS_API = '/api/workshop/loaner-bookings'

export type LoanerVehicle = components['schemas']['LoanerVehicleResponseDto'] & {
  vehicle?: {
    id: string
    make: string
    model: string
    year: number
    plate: string | null
    vin: string | null
  }
}

export type LoanerVehicleListResponse = {
  data: LoanerVehicle[]
}

export type CreateLoanerVehiclePayload = components['schemas']['CreateLoanerVehicleDto']

export type LoanerBooking = components['schemas']['LoanerBookingResponseDto']

export type LoanerBookingListResponse = {
  data: LoanerBooking[]
  asOf?: string
  nextCursor?: string | null
}

export type LoanerAvailabilityResponse = components['schemas']['LoanerAvailabilityResponseDto']

export type CreateLoanerBookingPayload = components['schemas']['CreateLoanerBookingDto']
export type HandOverLoanerBookingPayload = components['schemas']['HandOverLoanerBookingDto']
export type ReturnLoanerBookingPayload = components['schemas']['ReturnLoanerBookingDto']

export type CorrectLoanerReturnPayload = components['schemas']['CorrectLoanerReturnDto']

export type LoanerDamage = components['schemas']['LoanerDamageResponseDto']
export type LoanerBookingDamages = components['schemas']['LoanerBookingDamagesResponseDto']
export type LoanerDamageInput = components['schemas']['LoanerDamageInputDto']

export type LoanerReturnCostPreview = components['schemas']['LoanerReturnCostPreviewDto']

export type ListLoanerFleetOptions = {
  includeInactive?: boolean
}

export const loanerKeys = {
  all: ['loaner'] as const,
  fleet: (options?: ListLoanerFleetOptions) =>
    [...loanerKeys.all, 'fleet', options] as const,
  fleetDetail: (id: string) => [...loanerKeys.all, 'fleet', id] as const,
  availability: (from: string, to: string, asOf?: string) =>
    [...loanerKeys.all, 'availability', from, to, asOf ?? ''] as const,
  bookings: (loanerVehicleId?: string) =>
    [...loanerKeys.all, 'bookings', loanerVehicleId ?? 'all'] as const,
  bookingHistory: (loanerVehicleId: string) =>
    [...loanerKeys.all, 'booking-history', loanerVehicleId] as const,
  booking: (id: string) => [...loanerKeys.all, 'booking', id] as const,
  bookingsAt: (loanerVehicleId: string, at: string) =>
    [...loanerKeys.all, 'bookings-at', loanerVehicleId, at] as const,
  damages: (vehicleId: string) => [...loanerKeys.all, 'damages', vehicleId] as const,
  bookingDamages: (bookingId: string) => [...loanerKeys.all, 'booking-damages', bookingId] as const,
  damagePhoto: (vehicleId: string, damageId: string) =>
    [...loanerKeys.all, 'damage-photo', vehicleId, damageId] as const,
  lastReturn: (id: string) => [...loanerKeys.all, 'last-return', id] as const,
  lastOdometer: (id: string) => [...loanerKeys.all, 'last-odometer', id] as const,
  returnCost: (id: string, returnedAt = '') => [...loanerKeys.all, 'return-cost', id, returnedAt] as const,
  overdue: (asOf?: string) => [...loanerKeys.all, 'overdue', asOf ?? ''] as const,
  notPickedUp: (asOf?: string) => [...loanerKeys.all, 'not-picked-up', asOf ?? ''] as const,
}

export function useLoanerFleet(options?: ListLoanerFleetOptions, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<LoanerVehicleListResponse>({
    queryKey: loanerKeys.fleet(options),
    enabled,
    queryFn: async () => {
      const params = new URLSearchParams()
      if (options?.includeInactive !== undefined) {
        params.set('includeInactive', String(options.includeInactive))
      }
      const query = params.toString()
      return fetchJsonWithAuth(
        query ? `${LOANER_VEHICLES_API}?${query}` : LOANER_VEHICLES_API,
        "Failed to fetch loaner fleet",
      );
    },
  });
}

export type LoanerLastOdometer = components['schemas']['LoanerLastOdometerResponseDto']

/** Last known odometer of a loaner vehicle (vehicle record, else newest return reading). */
export function useLoanerLastOdometer(loanerVehicleId: string | undefined) {
  return useQuery<LoanerLastOdometer>({
    queryKey: loanerKeys.lastOdometer(loanerVehicleId ?? ''),
    enabled: Boolean(loanerVehicleId),
    queryFn: () =>
      fetchJsonWithAuth(
        `${LOANER_VEHICLES_API}/${loanerVehicleId}/last-odometer`,
        'Failed to fetch last odometer',
      ),
  })
}

export function useLoanerAvailability(from: string, to: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<LoanerAvailabilityResponse>({
    queryKey: loanerKeys.availability(from, to),
    enabled,
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      return fetchJsonWithAuth(
        `${LOANER_VEHICLES_API}/availability?${params.toString()}`,
        "Failed to fetch loaner availability",
      );
    },
  });
}

export function useCreateLoanerVehicle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateLoanerVehiclePayload) => {
      return fetchJsonWithAuth<LoanerVehicle>(
        LOANER_VEHICLES_API,
        "Failed to create loaner vehicle",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
    },
  });
}

export function useUpdateLoanerVehicle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'vehicle', 'update-rate'],
    mutationFn: async ({
      id,
      data,
    }: {
      id: string
      data: components['schemas']['UpdateLoanerVehicleDto']
    }) => {
      return fetchJsonWithAuth<LoanerVehicle>(
        `${LOANER_VEHICLES_API}/${id}`,
        "Failed to update loaner vehicle",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      // The vehicle status shows in the loaner summary of a work order (hand-over hint).
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  });
}

export function useDeleteLoanerVehicle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'vehicle', 'delete'],
    mutationFn: (id: string) =>
      fetchJsonWithAuth<{ id: string; deleted: boolean }>(
        `${LOANER_VEHICLES_API}/${id}`,
        "Failed to delete loaner vehicle",
        { method: "DELETE" },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
    },
  });
}

/** AUT-3996: notes damage order and cost bearer on the return's damages; the car goes into the workshop. */
export function useOpenLoanerDamageOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'damage', 'order'],
    mutationFn: ({ id, data }: { id: string; data: components['schemas']['LoanerDamageOrderDto'] }) =>
      fetchJsonWithAuth(`${LOANER_VEHICLES_API}/${id}/damage-order`, 'Failed to link damage order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}

/** AUT-3996: marks damages repaired; `release` also frees a car that stands in the workshop. */
export function useRepairLoanerDamages() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'damage', 'repair'],
    mutationFn: ({ id, data }: { id: string; data: components['schemas']['LoanerDamageRepairDto'] }) =>
      fetchJsonWithAuth(`${LOANER_VEHICLES_API}/${id}/damage-repairs`, 'Failed to mark loaner damages repaired', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}

/** Known damages of a loaner vehicle, shown at hand-over and return. */
export function useLoanerVehicleDamages(vehicleId: string | null | undefined) {
  return useQuery<{ data: LoanerDamage[] }>({
    queryKey: loanerKeys.damages(vehicleId ?? ''),
    enabled: Boolean(vehicleId),
    queryFn: async () => {
      return fetchJsonWithAuth(
        `/api/workshop/loaner-vehicles/${vehicleId}/damages`,
        "Failed to fetch loaner damages",
      );
    },
  });
}

/** Damages printed on one booking's protocol: known at hand-over, and new at return. */
export function useLoanerBookingDamages(bookingId: string) {
  return useQuery<LoanerBookingDamages>({
    queryKey: loanerKeys.bookingDamages(bookingId),
    enabled: Boolean(bookingId),
    queryFn: async () => {
      return fetchJsonWithAuth(
        `${LOANER_BOOKINGS_API}/${bookingId}/damages`,
        "Failed to fetch loaner booking damages",
      );
    },
  });
}

/** Photo of one damage, loaded on demand (the damage list carries no photos). */
export function useLoanerDamagePhoto(vehicleId: string, damageId: string, enabled: boolean) {
  return useQuery<{ photoDataUrl: string }>({
    queryKey: loanerKeys.damagePhoto(vehicleId, damageId),
    enabled,
    staleTime: Infinity,
    queryFn: async () => {
      return fetchJsonWithAuth(
        `/api/workshop/loaner-vehicles/${vehicleId}/damages/${damageId}/photo`,
        "Failed to fetch loaner damage photo",
      );
    },
  });
}

export function useLoanerReturnCostPreview(id: string | null, returnedAt?: string) {
  return useQuery<LoanerReturnCostPreview>({
    queryKey: loanerKeys.returnCost(id ?? '', returnedAt),
    enabled: Boolean(id),
    gcTime: 0,
    // Keeps the shown proposal while the one for another return time loads.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      return fetchJsonWithAuth(
        `${LOANER_BOOKINGS_API}/${id}/return-cost-preview${returnedAt ? `?${new URLSearchParams({ returnedAt })}` : ''}`,
        "Failed to fetch loaner return cost",
      );
    },
  });
}

/** Reserved and handed-over bookings: what blocks a vehicle now or later. Older ones load on request. */
const CURRENT_BOOKING_STATUSES = 'RESERVED,HANDED_OVER'
const BOOKING_HISTORY_PAGE_SIZE = 25

async function fetchLoanerBookings(params: Record<string, string>): Promise<LoanerBookingListResponse> {
  return fetchJsonWithAuth(
    `${LOANER_BOOKINGS_API}?${new URLSearchParams(params)}`,
    "Failed to fetch loaner bookings",
  );
}

/** Active and future bookings (of one vehicle, if given). Server-side filtered by tenant, site and status. */
export function useLoanerBookings(loanerVehicleId?: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<LoanerBookingListResponse>({
    queryKey: loanerKeys.bookings(loanerVehicleId),
    enabled,
    queryFn: () =>
      fetchLoanerBookings({
        status: CURRENT_BOOKING_STATUSES,
        ...(loanerVehicleId ? { loanerVehicleId } : {}),
      }),
  })
}

/** All bookings of one vehicle, newest first, a page at a time (loads only after the user asks for older ones). */
export function useLoanerBookingHistory(loanerVehicleId: string | null, { enabled }: { enabled: boolean }) {
  return useInfiniteQuery({
    queryKey: loanerKeys.bookingHistory(loanerVehicleId ?? ''),
    enabled: enabled && Boolean(loanerVehicleId),
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      fetchLoanerBookings({
        loanerVehicleId: loanerVehicleId ?? '',
        limit: String(BOOKING_HISTORY_PAGE_SIZE),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

/** Loans of a vehicle by real hand-over and return (open loans until now): all of them, or those out at `at`. */
export function fetchLoanerDrivenBookings(loanerVehicleId: string, at?: string) {
  return fetchLoanerBookings({
    loanerVehicleId,
    status: 'HANDED_OVER,RETURNED',
    ...(at ? { from: at, to: at } : {}),
  })
}

/** Who had the vehicle at that instant (AUT-3984). */
export function useLoanerBookingsAt(loanerVehicleId: string, at: string | null) {
  return useQuery<LoanerBookingListResponse>({
    queryKey: loanerKeys.bookingsAt(loanerVehicleId, at ?? ''),
    enabled: Boolean(at),
    queryFn: () => fetchLoanerDrivenBookings(loanerVehicleId, at ?? ''),
  })
}

export function useLoanerBooking(id: string) {
  return useQuery<LoanerBooking>({
    queryKey: loanerKeys.booking(id),
    queryFn: async () => {
      return fetchJsonWithAuth(
        `${LOANER_BOOKINGS_API}/${id}`,
        "Failed to fetch loaner booking",
      );
    },
    enabled: Boolean(id),
  });
}

export function useCreateLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: CreateLoanerBookingPayload) => {
      return fetchJsonWithAuth<LoanerBooking>(
        LOANER_BOOKINGS_API,
        "Failed to create loaner booking",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: loanerKeys.all })
      // The booking of a work order shows in the order header.
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  });
}

function postLoanerBookingAction(id: string, action: 'cancel' | 'no-show', errorMessage: string) {
  return fetchJsonWithAuth<LoanerBooking>(`${LOANER_BOOKINGS_API}/${id}/${action}`, errorMessage, {
    method: 'POST',
  })
}

function fetchLoanerBookingList(path: 'overdue' | 'not-picked-up', errorMessage: string, asOf?: string) {
  const params = new URLSearchParams()
  if (asOf) params.set('asOf', asOf)
  const query = params.toString()
  return fetchJsonWithAuth<LoanerBookingListResponse>(
    query ? `${LOANER_BOOKINGS_API}/${path}?${query}` : `${LOANER_BOOKINGS_API}/${path}`,
    errorMessage,
  )
}

/** Every booking change also re-reads the work orders: the order header badge shows the `loanerBooking` summary. */
export function invalidateLoanerBooking(queryClient: QueryClient, booking: LoanerBooking) {
  queryClient.invalidateQueries({ queryKey: loanerKeys.all })
  queryClient.invalidateQueries({ queryKey: loanerKeys.booking(booking.id) })
  queryClient.invalidateQueries({ queryKey: workshopKeys.all })
}

export function useCancelLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => postLoanerBookingAction(id, 'cancel', 'Failed to cancel loaner booking'),
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  });
}

export function useNoShowLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'no-show'],
    mutationFn: (id: string) => postLoanerBookingAction(id, 'no-show', 'Failed to record no-show'),
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  });
}

export function useHandOverLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: HandOverLoanerBookingPayload;
    }) => {
      return fetchJsonWithAuth<LoanerBooking>(
        `${LOANER_BOOKINGS_API}/${id}/hand-over`,
        "Failed to record hand-over",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  });
}

export function useReturnLoanerBooking() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: ReturnLoanerBookingPayload;
    }) => {
      return fetchJsonWithAuth<LoanerBooking>(
        `${LOANER_BOOKINGS_API}/${id}/return`,
        "Failed to record return",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  });
}

/** The only return of a loaner vehicle that can still be corrected (null without one). */
export function useLoanerLastReturn(loanerVehicleId: string) {
  return useQuery<{ booking: LoanerBooking | null }>({
    queryKey: loanerKeys.lastReturn(loanerVehicleId),
    gcTime: 0,
    queryFn: () =>
      fetchJsonWithAuth(`${LOANER_VEHICLES_API}/${loanerVehicleId}/last-return`, 'Failed to fetch last return'),
  })
}

export function useCorrectLoanerReturn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'correct-return'],
    mutationFn: ({ id, data }: { id: string; data: CorrectLoanerReturnPayload }) =>
      fetchJsonWithAuth<LoanerBooking>(`${LOANER_BOOKINGS_API}/${id}/return-correction`, 'Failed to correct return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: (booking) => invalidateLoanerBooking(queryClient, booking),
  })
}

export function useOverdueLoanerBookings(asOf?: string) {
  return useQuery<LoanerBookingListResponse>({
    queryKey: loanerKeys.overdue(asOf),
    queryFn: () => fetchLoanerBookingList('overdue', 'Failed to fetch overdue loaner bookings', asOf),
  });
}

export function useNotPickedUpLoanerBookings(asOf?: string) {
  return useQuery<LoanerBookingListResponse>({
    queryKey: loanerKeys.notPickedUp(asOf),
    queryFn: () => fetchLoanerBookingList('not-picked-up', 'Failed to fetch not picked up loaner bookings', asOf),
  });
}

export function getLoanerBookingCustomerLabel(booking: LoanerBooking) {
  if (booking.customer?.companyName) {
    return booking.customer.companyName
  }
  if (booking.customer) {
    return `${booking.customer.firstName} ${booking.customer.lastName}`.trim()
  }
  return booking.customerId ?? ''
}
