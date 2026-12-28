import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { withBringQuestions } from '@/features/workshop/bring-time/bring-questions'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth } from './api-error'
import { authSessionKeys } from './auth-session'
import { dropGewaehrleistungDueLists, workshopKeys } from './workshop'
import { i18n } from '@/lib/i18n'

export type OnlineBookingSettings = components['schemas']['OnlineBookingSettingsResponseDto']
export type UpdateOnlineBookingSettingsPayload = components['schemas']['UpdateOnlineBookingSettingsDto']
export type AppointmentType = components['schemas']['WorkshopAppointmentTypeResponseDto']
export type CreateAppointmentTypePayload = components['schemas']['CreateWorkshopAppointmentTypeDto']
export type UpdateAppointmentTypePayload = components['schemas']['UpdateWorkshopAppointmentTypeDto']

export const onlineBookingKeys = {
  all: ['online-booking'] as const,
  settings: () => [...onlineBookingKeys.all, 'settings'] as const,
  types: () => [...onlineBookingKeys.all, 'appointment-types'] as const,
  retention: () => [...onlineBookingKeys.all, 'retention'] as const,
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

export function useOnlineBookingSettings(options?: { enabled?: boolean }) {
  return useQuery<OnlineBookingSettings>({
    queryKey: onlineBookingKeys.settings(),
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<OnlineBookingSettings>(
        '/api/online-booking/settings',
        i18n.t('settings:onlineBooking.loadFailed'),
        { signal },
      ),
  })
}

export function useUpdateOnlineBookingSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'settings', 'update'],
    mutationFn: (payload: UpdateOnlineBookingSettingsPayload) =>
      fetchJsonWithAuth<OnlineBookingSettings>(
        '/api/online-booking/settings',
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: (settings) => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.settings() })
      void queryClient.invalidateQueries({ queryKey: bookingRequestKeys.all })
      // While online booking is off the type list answers 403: mark it stale without refetching it.
      void queryClient.invalidateQueries({
        queryKey: onlineBookingKeys.types(),
        refetchType: settings.enabled ? 'active' : 'none',
      })
      void queryClient.invalidateQueries({ queryKey: authSessionKeys.all })
    },
  })
}

export function useAppointmentTypes(options?: { enabled?: boolean }) {
  return useQuery<AppointmentType[]>({
    queryKey: onlineBookingKeys.types(),
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<AppointmentType[]>(
        '/api/online-booking/appointment-types',
        i18n.t('settings:onlineBooking.loadFailed'),
        { signal },
      ),
  })
}

export function useCreateAppointmentType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'type', 'create'],
    mutationFn: (payload: CreateAppointmentTypePayload) =>
      fetchJsonWithAuth<AppointmentType>(
        '/api/online-booking/appointment-types',
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.types() })
    },
  })
}

export function useUpdateAppointmentType() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'type', 'update'],
    mutationFn: ({ id, data }: { id: string; data: UpdateAppointmentTypePayload }) =>
      fetchJsonWithAuth<AppointmentType>(
        `/api/online-booking/appointment-types/${id}`,
        i18n.t('settings:onlineBooking.saveFailed'),
        { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(data) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: onlineBookingKeys.types() })
    },
  })
}

export type BookingRequestItem = components['schemas']['BookingRequestListItemDto']
export type BookingRequestDecision = components['schemas']['BookingRequestDecisionResponseDto']
export type AcceptBookingRequestPayload = components['schemas']['AcceptBookingRequestDto']
export type BookingRequestRejectReason = components['schemas']['RejectBookingRequestDto']['reason']

export type BookingRequestMatch = components['schemas']['BookingRequestMatchResponseDto']

export const BOOKING_REQUEST_REJECT_REASONS: readonly BookingRequestRejectReason[] = [
  'NO_CAPACITY',
  'SERVICE_NOT_OFFERED',
  'CONTACT_US',
  'OTHER',
]

export type BookingRequestHistoryItem = components['schemas']['BookingRequestHistoryItemDto']
type BookingRequestHistoryPage = components['schemas']['BookingRequestHistoryResponseDto']

export const bookingRequestKeys = {
  all: ['online-booking', 'requests'] as const,
  summary: () => [...bookingRequestKeys.all, 'summary'] as const,
  match: (id: string) => [...bookingRequestKeys.all, 'match', id] as const,
  histories: () => [...bookingRequestKeys.all, 'history'] as const,
  history: (q: string) => [...bookingRequestKeys.histories(), q] as const,
}

export type BookingRequestSummary = components['schemas']['BookingRequestSummaryResponseDto']

/** Open requests of the active site and the soonest hold expiry (AUT-1885). Under `all`, so realtime and decisions refresh it. */
export function useBookingRequestSummary(options?: { enabled?: boolean }) {
  return useQuery<BookingRequestSummary>({
    queryKey: bookingRequestKeys.summary(),
    enabled: options?.enabled ?? true,
    // The "expires soon" colour is derived from the clock, so re-read once a minute even without realtime events.
    refetchInterval: 60_000,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<BookingRequestSummary>(
        '/api/online-booking/requests/summary',
        i18n.t('workshop:bookingRequests.loadFailed'),
        { signal },
      ),
  })
}

/** AUT-1891: decided and expired requests, newest first, cursor-paged. */
export function useBookingRequestHistory(q: string, options?: { enabled?: boolean }) {
  return useInfiniteQuery({
    queryKey: bookingRequestKeys.history(q),
    enabled: options?.enabled ?? true,
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (pageParam) params.set('cursor', pageParam)
      const query = params.toString()
      return fetchJsonWithAuth<BookingRequestHistoryPage>(
        `/api/online-booking/requests/history${query ? `?${query}` : ''}`,
        i18n.t('workshop:bookingRequests.loadFailed'),
        { signal },
      )
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

/** Preview of the customer and vehicle an accept would use (AUT-1881); read-only. */
export function useBookingRequestMatch(id: string, options?: { enabled?: boolean }) {
  return useQuery<BookingRequestMatch>({
    queryKey: bookingRequestKeys.match(id),
    enabled: options?.enabled ?? true,
    // Customers may have been created since: every opening of the dialog loads the preview anew.
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<BookingRequestMatch>(
        `/api/online-booking/requests/${id}/match`,
        i18n.t('workshop:bookingRequests.matchFailed'),
        { signal },
      ),
  })
}

export function useBookingRequests(options?: { enabled?: boolean }) {
  return useQuery<BookingRequestItem[]>({
    queryKey: bookingRequestKeys.all,
    enabled: options?.enabled ?? true,
    // A colleague's decision or an expired hold drops a card without any local event (AUT-1893).
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const body = await fetchJsonWithAuth<components['schemas']['BookingRequestListResponseDto']>(
        '/api/online-booking/requests',
        i18n.t('workshop:bookingRequests.loadFailed'),
        { signal },
      )
      return body.items
    },
  })
}

/** Server-confirmed: the server decides capacity, so nothing is applied before the answer. */
export function useAcceptBookingRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'request', 'accept'],
    mutationFn: ({ id, data }: { id: string; data?: AcceptBookingRequestPayload }) =>
      withBringQuestions((answer) =>
        fetchJsonWithAuth<BookingRequestDecision>(
          `/api/online-booking/requests/${id}/accept`,
          i18n.t('workshop:bookingRequests.acceptFailed'),
          {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({ ...data, ...answer }),
          },
        ),
      ),
    onSettled: () => {
      // The accepted request creates an order and a planner slot: refresh the lists, order list, planner and board.
      // The match previews of decided requests are left alone: they would refetch into a 404.
      void queryClient.invalidateQueries({
        queryKey: bookingRequestKeys.all,
        predicate: (query) => query.queryKey[2] !== 'match',
      })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
      dropGewaehrleistungDueLists(queryClient)
    },
  })
}

export function useRejectBookingRequest() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'request', 'reject'],
    mutationFn: ({ id, reason, note }: { id: string; reason: BookingRequestRejectReason; note?: string }) =>
      fetchJsonWithAuth<BookingRequestDecision>(
        `/api/online-booking/requests/${id}/reject`,
        i18n.t('workshop:bookingRequests.rejectFailed'),
        { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ reason, note }) },
      ),
    onSettled: () => {
      // The match previews of decided requests are left alone: they would refetch into a 404.
      void queryClient.invalidateQueries({
        queryKey: bookingRequestKeys.all,
        predicate: (query) => query.queryKey[2] !== 'match',
      })
      // The rejected request frees its time on the planner.
      void queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
    },
  })
}

export type BookingRetentionStatus = components['schemas']['BookingRetentionStatusDto']

export function useBookingRetentionStatus() {
  return useQuery<BookingRetentionStatus>({
    queryKey: onlineBookingKeys.retention(),
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<BookingRetentionStatus>(
        '/api/online-booking/retention',
        i18n.t('settings:onlineBooking.retention.loadFailed'),
        { signal },
      ),
  })
}

export function useApproveBookingRetention() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'retention', 'approve'],
    mutationFn: () =>
      fetchJsonWithAuth<BookingRetentionStatus>(
        '/api/online-booking/retention/approve',
        i18n.t('settings:onlineBooking.retention.approveFailed'),
        { method: 'POST' },
      ),
    onSuccess: (status) => queryClient.setQueryData(onlineBookingKeys.retention(), status),
  })
}

export function useSetBookingRetentionHold() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['online-booking', 'request', 'retention-hold'],
    mutationFn: ({ id, hold }: { id: string; hold: boolean }) =>
      fetchJsonWithAuth<components['schemas']['BookingRetentionHoldResponseDto']>(
        `/api/online-booking/requests/${id}/retention-hold`,
        i18n.t('workshop:bookingRequests.holdFailed'),
        { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ hold }) },
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: bookingRequestKeys.histories() })
    },
  })
}
