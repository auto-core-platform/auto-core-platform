import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { parseHttpError } from '@/lib/error-utils'
import type { HttpError } from '@/lib/error-utils'
import { employeeKeys } from './employees'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { mechanicQueueKeys } from './mechanic'
import { workshopKeys } from './workshop'
import { isNetworkError } from './network-error'

const HR_API = '/api/hr'

/** While an employee is clocked in the server totals keep growing, so the day summary is refetched. */
export const RUNNING_REFETCH_MS = 30_000
function refetchWhileRunning(query: { state: { data?: { summary?: { runningSince?: string | null } } } }) {
  return query.state.data?.summary?.runningSince ? RUNNING_REFETCH_MS : false
}

export type HrMeResponse = components['schemas']['HrMeResponseDto']
export type HrClockResponse = components['schemas']['ClockResponseDto']
type HrAttendanceReportContext = components['schemas']['AttendanceReportContextDto']
export type PunchClockPayload = components['schemas']['PunchClockDto']
export type PunchResponse = components['schemas']['PunchResponseDto']
export type AttendanceDaySummary = components['schemas']['AttendanceDaySummaryDto']
export type AttendanceDayTotals = components['schemas']['AttendanceDayTotalsDto']
export type AttendanceCalendarDay = components['schemas']['AttendanceCalendarDayDto']
export type AttendanceEvent = components['schemas']['AttendanceEventResponseDto']
export type CreateHrAttendancePayload = components['schemas']['CreateHrAttendanceDto']
export type CreateAttendanceShiftPayload = components['schemas']['CreateHrAttendanceShiftDto']
export type CancelAttendancePayload = components['schemas']['CancelHrAttendanceDto']
export type CorrectAttendancePayload = components['schemas']['CorrectHrAttendanceDto']
export type MyLeaveResponse = components['schemas']['MyLeaveResponseDto']
export type CreateLeavePayload = components['schemas']['CreateMyLeaveDto']
export type CreateEmployeeLeavePayload = components['schemas']['CreateEmployeeLeaveDto']
export type LeavePreview = components['schemas']['LeavePreviewResponseDto']
export type LeavePlannedOrder = components['schemas']['LeavePlannedOrderDto']
export type LeavePlannedOrdersParams = { employeeId?: string; startOn: string; endOn: string }
export type LeavePreviewParams = { employeeId?: string; startOn: string; endOn: string; dayPart?: LeaveRequest['dayPart']; excludeLeaveId?: string }
export type LeaveRequest = components['schemas']['LeaveRequestResponseDto']
export type LeaveNotice = components['schemas']['LeaveNoticeResponseDto']
export type SickInterruptionPayload = components['schemas']['SickInterruptionDto']
export type SickInterruption = components['schemas']['SickInterruptionResponseDto']
export type UpdateLeavePayload = components['schemas']['UpdateLeaveRequestDto']
export type PatchLeaveBalancePayload = components['schemas']['PatchLeaveBalanceDto']
export type LeaveBalanceResponse = components['schemas']['LeaveBalanceResponseDto']
export type EmployeeWorkScheduleResponse = components['schemas']['EmployeeWorkScheduleResponseDto']
export type EmployeeWorkScheduleVersion =
  components['schemas']['EmployeeWorkScheduleVersionResponseDto']
export type EmployeeWorkScheduleDay = components['schemas']['EmployeeWorkScheduleDayDto']
export type CreateEmployeeWorkSchedulePayload =
  components['schemas']['CreateEmployeeWorkScheduleDto']
export type WorkScheduleLeavePreview = components['schemas']['WorkScheduleLeavePreviewResponseDto']
export type UpdateEmployeeWorkSchedulePayload =
  components['schemas']['UpdateEmployeeWorkScheduleDto']

function normalizeOptionalEmployeeId(employeeId?: string): string | undefined {
  return employeeId || undefined
}

export const hrKeys = {
  all: ['hr'] as const,
  me: () => [...hrKeys.all, 'me'] as const,
  clock: () => [...hrKeys.all, 'clock'] as const,
  attendance: (from: string, to: string, employeeId?: string) =>
    [...hrKeys.all, 'attendance', from, to, normalizeOptionalEmployeeId(employeeId) ?? 'all'] as const,
  attendanceDayTotals: (from: string, to: string) => [...hrKeys.all, 'attendance-day-totals', from, to] as const,
  attendanceReportContext: () => [...hrKeys.all, 'attendance-report-context'] as const,
  attendanceHomeSites: (day: string) => [...hrKeys.all, 'attendance-home-sites', day] as const,
  attendanceCalendar: (from: string, to: string) => [...hrKeys.all, 'attendance-calendar', from, to] as const,
  myAttendance: (from: string, to: string) => [...hrKeys.all, 'me-attendance', from, to] as const,
  myAttendanceDayTotals: (from: string, to: string) => [...hrKeys.all, 'me-attendance-day-totals', from, to] as const,
  attendanceSummary: (day: string, employeeId: string) =>
    [...hrKeys.all, 'attendance-summary', day, employeeId] as const,
  employeeClock: (employeeId: string | null) =>
    [...hrKeys.all, 'employee-clock', employeeId ?? 'none'] as const,
  myLeave: (year: number) => [...hrKeys.all, 'me-leave', year] as const,
  myLeaveNotices: () => [...hrKeys.all, 'me-leave-notices'] as const,
  leave: (from: string, to: string, employeeId?: string) =>
    [...hrKeys.all, 'leave', from, to, normalizeOptionalEmployeeId(employeeId) ?? 'all'] as const,
  pendingLeave: () => [...hrKeys.all, 'leave-pending'] as const,
  managerLeaveNotices: () => [...hrKeys.all, 'leave-notices'] as const,
  leaveSettings: () => [...hrKeys.all, 'leave-settings'] as const,
  attendanceHints: (params: object) => [...hrKeys.all, 'attendance-hints', params] as const,
  attendanceRules: () => [...hrKeys.all, 'attendance-rules'] as const,
  leavePreview: (employeeId: string | undefined, startOn: string, endOn: string, dayPart: string = 'FULL', excludeLeaveId: string | null = null) =>
    [...hrKeys.all, 'leave-preview', normalizeOptionalEmployeeId(employeeId) ?? 'me', startOn, endOn, dayPart, excludeLeaveId] as const,
  workSchedule: (employeeId: string) => [...hrKeys.all, 'work-schedule', employeeId] as const,
  /** Under the planner prefix: whatever moves or reassigns an order (mutations, realtime events) refreshes it. */
  leavePlannedOrders: (employeeId: string | undefined, startOn: string, endOn: string) =>
    [...workshopKeys.planner(), 'leave-planned-orders', normalizeOptionalEmployeeId(employeeId) ?? 'me', startOn, endOn] as const,
  workScheduleLeavePreview: (employeeId: string, payload: unknown, scheduleId?: string | null) =>
    [...hrKeys.all, 'work-schedule', employeeId, 'leave-preview', scheduleId ?? 'new', payload] as const,
}

export class HrApiError extends Error {
  readonly status: number

  readonly data: HttpError['data']

  constructor(message: string, status: number, data?: HttpError['data']) {
    super(message)
    this.name = 'HrApiError'
    this.status = status
    this.data = data
  }
}

export async function parseHrResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const { message, status, data } = await parseHttpError(response)
    throw new HrApiError(message, status, data)
  }

  return response.json() as Promise<T>
}

function addQueryParameter(params: URLSearchParams, name: string, value?: string | null) {
  if (value) params.set(name, value)
}

function withQuery(path: string, params: URLSearchParams): string {
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function invalidateHrQueries(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: hrKeys.all })
}

async function invalidateLeaveQueries(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: hrKeys.all }),
    queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
    queryClient.invalidateQueries({ queryKey: workshopKeys.planner() }),
  ])
}

async function invalidateWorkScheduleQueries(
  queryClient: QueryClient,
  employeeId: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: hrKeys.workSchedule(employeeId) }),
    queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
    queryClient.invalidateQueries({ queryKey: hrKeys.all }),
  ])
}

export function useHrMe() {
  return useQuery<HrMeResponse, HrApiError>({
    queryKey: hrKeys.me(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${HR_API}/me`)
      return parseHrResponse<HrMeResponse>(response)
    },
  })
}

export function useHrMeClock(options?: { refetchOnMount: 'always' }) {
  return useQuery<HrClockResponse, HrApiError>({
    ...options,
    queryKey: hrKeys.clock(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${HR_API}/me/clock`)
      return parseHrResponse<HrClockResponse>(response)
    },
    refetchInterval: refetchWhileRunning,
  })
}

export function useHrEmployeeClock(employeeId: string | null) {
  return useQuery<HrClockResponse, HrApiError>({
    queryKey: hrKeys.employeeClock(employeeId),
    queryFn: async () => {
      if (!employeeId) {
        throw new Error('Employee ID is required to fetch attendance clock')
      }

      const response = await fetchWithAuth(`${HR_API}/attendance/${employeeId}/clock`)
      return parseHrResponse<HrClockResponse>(response)
    },
    enabled: Boolean(employeeId),
    refetchInterval: refetchWhileRunning,
  })
}

export function useHrAttendance(from: string, to: string, employeeId?: string) {
  const normalizedEmployeeId = normalizeOptionalEmployeeId(employeeId)

  return useQuery<AttendanceEvent[], HrApiError>({
    queryKey: hrKeys.attendance(from, to, normalizedEmployeeId),
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      addQueryParameter(params, 'employeeId', normalizedEmployeeId)
      const response = await fetchWithAuth(withQuery(`${HR_API}/attendance`, params))
      return parseHrResponse<AttendanceEvent[]>(response)
    },
  })
}

/** Day totals per employee and local day, computed by the server (one rule for month, CSV and team rows). */
export function useHrAttendanceDayTotals(from: string, to: string, options: { live?: boolean } = {}) {
  return useQuery<AttendanceDayTotals[], HrApiError>({
    queryKey: hrKeys.attendanceDayTotals(from, to),
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      const response = await fetchWithAuth(withQuery(`${HR_API}/attendance/day-totals`, params))
      return parseHrResponse<AttendanceDayTotals[]>(response)
    },
    refetchInterval: options.live ? RUNNING_REFETCH_MS : false,
  })
}

/** Tenant time zone and employee names for the month report; readable without the employee list (AUT-3018). */
export function useHrAttendanceReportContext() {
  return useQuery<HrAttendanceReportContext, HrApiError>({
    queryKey: hrKeys.attendanceReportContext(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${HR_API}/attendance/report-context`)
      return parseHrResponse<HrAttendanceReportContext>(response)
    },
  })
}

/** Absences, holidays and scheduled working days per employee and local day (month view and payroll CSVs). */
export function useHrAttendanceCalendar(from: string, to: string) {
  return useQuery<AttendanceCalendarDay[], HrApiError>({
    queryKey: hrKeys.attendanceCalendar(from, to),
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      const response = await fetchWithAuth(withQuery(`${HR_API}/attendance/calendar`, params))
      return parseHrResponse<AttendanceCalendarDay[]>(response)
    },
  })
}

export function useHrAttendanceHomeSites(day: string) {
  return useQuery<components['schemas']['AttendanceHomeSitesDto'], HrApiError>({
    queryKey: hrKeys.attendanceHomeSites(day),
    queryFn: async () => {
      const params = new URLSearchParams({ day })
      const response = await fetchWithAuth(withQuery(`${HR_API}/attendance/home-sites`, params))
      return parseHrResponse<components['schemas']['AttendanceHomeSitesDto']>(response)
    },
  })
}

/** Own events (AUT-3021): the server takes the person from the session. */
export function useHrMyAttendance(from: string, to: string) {
  return useQuery<AttendanceEvent[], HrApiError>({
    queryKey: hrKeys.myAttendance(from, to),
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      return parseHrResponse<AttendanceEvent[]>(await fetchWithAuth(withQuery(`${HR_API}/me/attendance/events`, params)))
    },
  })
}

export function useHrMyAttendanceDayTotals(from: string, to: string, options: { live?: boolean } = {}) {
  return useQuery<AttendanceDayTotals[], HrApiError>({
    queryKey: hrKeys.myAttendanceDayTotals(from, to),
    queryFn: async () => {
      const params = new URLSearchParams({ from, to })
      return parseHrResponse<AttendanceDayTotals[]>(await fetchWithAuth(withQuery(`${HR_API}/me/attendance/day-totals`, params)))
    },
    refetchInterval: options.live ? RUNNING_REFETCH_MS : false,
  })
}

export function useHrAttendanceSummary(day: string, employeeId: string) {
  return useQuery<AttendanceDaySummary, HrApiError>({
    queryKey: hrKeys.attendanceSummary(day, employeeId),
    queryFn: async () => {
      const params = new URLSearchParams({ day, employeeId })
      const response = await fetchWithAuth(withQuery(`${HR_API}/attendance/summary`, params))
      return parseHrResponse<AttendanceDaySummary>(response)
    },
    enabled: Boolean(day && employeeId),
    refetchInterval: (query) => (query.state.data?.runningSince ? RUNNING_REFETCH_MS : false),
  })
}

export function useMyLeave(year: number) {
  return useQuery<MyLeaveResponse, HrApiError>({
    queryKey: hrKeys.myLeave(year),
    queryFn: async () => {
      const params = new URLSearchParams({ year: String(year) })
      const response = await fetchWithAuth(withQuery(`${HR_API}/me/leave`, params))
      return parseHrResponse<MyLeaveResponse>(response)
    },
  })
}

/** Team leave needs `hr.leave.read` (AUT-2748): without it no request is sent. */
export function useTeamLeave(from = '', to = '', employeeId?: string, active = true) {
  const enabled = can(useAccess(), 'hr.leave.read') && active
  const normalizedEmployeeId = normalizeOptionalEmployeeId(employeeId)

  return useQuery<LeaveRequest[], HrApiError>({
    enabled,
    queryKey: hrKeys.leave(from, to, normalizedEmployeeId),
    queryFn: async () => {
      const params = new URLSearchParams()
      addQueryParameter(params, 'from', from)
      addQueryParameter(params, 'to', to)
      addQueryParameter(params, 'employeeId', normalizedEmployeeId)
      const response = await fetchWithAuth(withQuery(`${HR_API}/leave`, params))
      return parseHrResponse<LeaveRequest[]>(response)
    },
  })
}

export type LeaveSettings = components['schemas']['LeaveSettingsDto']

export function useMyLeaveNotices(enabled = true) {
  return useQuery<LeaveNotice[], HrApiError>({
    queryKey: hrKeys.myLeaveNotices(),
    enabled,
    queryFn: async () => parseHrResponse<LeaveNotice[]>(await fetchWithAuth(`${HR_API}/me/leave/notices`)),
  })
}

export function useMarkMyLeaveNoticeRead() {
  const queryClient = useQueryClient()
  return useMutation<void, HrApiError, string>({
    mutationKey: ['hr', 'me-leave-notices', 'read'],
    mutationFn: async (id) => {
      const response = await fetchWithAuth(`${HR_API}/me/leave/notices/${id}/read`, { method: 'POST' })
      if (!response.ok) await parseHrResponse<unknown>(response)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hrKeys.myLeaveNotices() }),
  })
}

/** Open leave requests (OWNER/ADMIN only: enable only for managers). */
export function usePendingLeave(enabled: boolean) {
  return useQuery<LeaveRequest[], HrApiError>({
    queryKey: hrKeys.pendingLeave(),
    enabled,
    queryFn: async () => parseHrResponse<LeaveRequest[]>(await fetchWithAuth(`${HR_API}/leave/pending`)),
  })
}

export function useManagerLeaveNotices(enabled: boolean) {
  return useQuery<LeaveNotice[], HrApiError>({
    queryKey: hrKeys.managerLeaveNotices(),
    enabled,
    queryFn: async () => parseHrResponse<LeaveNotice[]>(await fetchWithAuth(`${HR_API}/leave/notices`)),
  })
}

export function useMarkManagerLeaveNoticeRead() {
  const queryClient = useQueryClient()
  return useMutation<void, HrApiError, string>({
    mutationKey: ['hr', 'leave-notices', 'read'],
    mutationFn: async (id) => {
      const response = await fetchWithAuth(`${HR_API}/leave/notices/${id}/read`, { method: 'POST' })
      if (!response.ok) await parseHrResponse<unknown>(response)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hrKeys.managerLeaveNotices() }),
  })
}

export function useLeaveSettings(enabled: boolean) {
  return useQuery<LeaveSettings, HrApiError>({
    queryKey: hrKeys.leaveSettings(),
    enabled,
    queryFn: async () => parseHrResponse<LeaveSettings>(await fetchWithAuth(`${HR_API}/leave/settings`)),
  })
}

export function useUpdateLeaveSettings() {
  const queryClient = useQueryClient()
  return useMutation<LeaveSettings, HrApiError, LeaveSettings>({
    mutationKey: ['hr', 'leave-settings', 'update'],
    mutationFn: async (data) => {
      const response = await fetchWithAuth(`${HR_API}/leave/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      return parseHrResponse<LeaveSettings>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useDecideLeave() {
  const queryClient = useQueryClient()
  return useMutation<LeaveRequest, HrApiError, { id: string; decision: 'approve' } | { id: string; decision: 'reject'; reason: string }>({
    mutationKey: ['hr', 'leave', 'decide'],
    mutationFn: async (input) => {
      if (input.decision === 'approve') {
        return parseHrResponse<LeaveRequest>(await fetchWithAuth(`${HR_API}/leave/${input.id}/approve`, { method: 'POST' }))
      }
      const response = await fetchWithAuth(`${HR_API}/leave/${input.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: input.reason }),
      })
      return parseHrResponse<LeaveRequest>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
    // A request decided elsewhere (409) must disappear from the open list.
    onError: () => queryClient.invalidateQueries({ queryKey: hrKeys.pendingLeave() }),
  })
}

export function useLeavePreview(params: LeavePreviewParams, enabled: boolean) {
  return useQuery<LeavePreview, HrApiError>({
    queryKey: hrKeys.leavePreview(params.employeeId, params.startOn, params.endOn, params.dayPart, params.excludeLeaveId),
    enabled,
    retry: false,
    queryFn: async () => {
      const search = new URLSearchParams({ startOn: params.startOn, endOn: params.endOn })
      addQueryParameter(search, 'employeeId', normalizeOptionalEmployeeId(params.employeeId))
      if (params.dayPart && params.dayPart !== 'FULL') search.set('dayPart', params.dayPart)
      addQueryParameter(search, 'excludeLeaveId', params.excludeLeaveId)
      const response = await fetchWithAuth(withQuery(`${HR_API}/leave/preview`, search))
      return parseHrResponse<LeavePreview>(response)
    },
  })
}

/** AUT-3105: open orders of the employee that overlap the leave range, at every site the caller may see. */
export function useLeavePlannedOrderList(params: LeavePlannedOrdersParams, enabled: boolean) {
  return useQuery<components['schemas']['LeavePlannedOrdersResponseDto'], HrApiError>({
    queryKey: hrKeys.leavePlannedOrders(params.employeeId, params.startOn, params.endOn),
    enabled,
    retry: false,
    queryFn: async () => {
      const search = new URLSearchParams({ startOn: params.startOn, endOn: params.endOn })
      addQueryParameter(search, 'employeeId', normalizeOptionalEmployeeId(params.employeeId))
      const response = await fetchWithAuth(withQuery(`${HR_API}/leave/planned-orders`, search))
      return parseHrResponse<components['schemas']['LeavePlannedOrdersResponseDto']>(response)
    },
  })
}

export function usePunchClock() {
  const queryClient = useQueryClient()

  // AUT-2999: offline must fail at once; a paused punch would be booked later with the reconnect time.
  return useMutation<PunchResponse, HrApiError, PunchClockPayload>({
    networkMode: "always",
    retry: false,
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/me/clock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<PunchResponse>(response)
    },
    // AUT-1478: leaving/pausing closes open task time server-side.
    onSuccess: async () => {
      await Promise.all([
        invalidateHrQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: mechanicQueueKeys.all }),
      ])
    },
    // AUT-1380: a stale punch (409) must reload the real state. Offline changed nothing: keep the bar as it is (AUT-2999).
    onError: (error) => (isNetworkError(error) ? undefined : invalidateHrQueries(queryClient)),
  })
}

export function usePunchEmployeeClock() {
  const queryClient = useQueryClient()

  // AUT-2999: offline must fail at once; a paused punch would be booked later with the reconnect time.
  return useMutation<PunchResponse, HrApiError, CreateHrAttendancePayload>({
    networkMode: "always",
    retry: false,
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/attendance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<PunchResponse>(response)
    },
    onSuccess: () => invalidateHrQueries(queryClient),
    onError: (error) => (isNetworkError(error) ? undefined : invalidateHrQueries(queryClient)),
  })
}

/** Manager entries written as several events at once; a server refusal refetches, the day may have changed. */
function useAttendanceBatchMutation<TPayload>(path: 'break' | 'shift') {
  const queryClient = useQueryClient()

  // AUT-2999: offline must fail at once; a paused write would be booked later, even after "Abbrechen".
  return useMutation<PunchResponse, HrApiError, TPayload>({
    networkMode: 'always',
    retry: false,
    mutationKey: ['hr', `attendance-${path}`],
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/attendance/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<PunchResponse>(response)
    },
    onSuccess: () => invalidateHrQueries(queryClient),
    onError: (error) => (isNetworkError(error) ? undefined : invalidateHrQueries(queryClient)),
  })
}

export function useCreateAttendanceBreak() {
  return useAttendanceBatchMutation<components['schemas']['CreateHrAttendanceBreakDto']>('break')
}

export function useCreateAttendanceShift() {
  return useAttendanceBatchMutation<CreateAttendanceShiftPayload>('shift')
}

function useAttendanceEventMutation<TPayload>(action: 'cancel' | 'correct' | 'confirm-review') {
  const queryClient = useQueryClient()

  return useMutation<PunchResponse, HrApiError, { eventId: string; payload: TPayload }>({
    mutationKey: ['hr', 'attendance-event', action],
    mutationFn: async ({ eventId, payload }) => {
      const response = await fetchWithAuth(`${HR_API}/attendance/${eventId}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<PunchResponse>(response)
    },
    onSuccess: () => invalidateHrQueries(queryClient),
  })
}

export function useCancelAttendanceEvent() {
  return useAttendanceEventMutation<CancelAttendancePayload>('cancel')
}

export function useCorrectAttendanceEvent() {
  return useAttendanceEventMutation<CorrectAttendancePayload>('correct')
}

/** AUT-3012: "Stimmt so" for a flagged shift; the punches stay unchanged. */
export function useConfirmAttendanceReview() {
  return useAttendanceEventMutation<Record<string, never>>('confirm-review')
}

export function useCreateLeave() {
  const queryClient = useQueryClient()

  return useMutation<LeaveRequest, HrApiError, CreateLeavePayload>({
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/me/leave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<LeaveRequest>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useCreateEmployeeLeave() {
  const queryClient = useQueryClient()

  return useMutation<LeaveRequest, HrApiError, CreateEmployeeLeavePayload>({
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/leave`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<LeaveRequest>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

/** AUT-3088: sick leave over booked vacation, booked in one step. */
export function useCreateSickInterruption() {
  const queryClient = useQueryClient()

  return useMutation<SickInterruption, HrApiError, SickInterruptionPayload>({
    mutationKey: ['hr', 'leave', 'sick-interruption'],
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/leave/sick-interruption`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<SickInterruption>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useUndoSickInterruption() {
  const queryClient = useQueryClient()

  return useMutation<void, HrApiError, SickInterruption['undo']>({
    mutationKey: ['hr', 'leave', 'sick-interruption', 'undo'],
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/leave/sick-interruption/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      // 204 has no body.
      if (!response.ok) await parseHrResponse(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useCancelLeave() {
  const queryClient = useQueryClient()

  return useMutation<LeaveRequest, HrApiError, { id: string; reason?: string }>({
    mutationFn: async ({ id, reason }) => {
      const response = await fetchWithAuth(`${HR_API}/leave/${id}/cancel`, {
        method: 'POST',
        ...(reason ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) } : {}),
      })
      return parseHrResponse<LeaveRequest>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useUpdateLeave() {
  const queryClient = useQueryClient()

  return useMutation<LeaveRequest, HrApiError, { id: string; data: UpdateLeavePayload }>({
    mutationFn: async ({ id, data }) => {
      const response = await fetchWithAuth(`${HR_API}/leave/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      return parseHrResponse<LeaveRequest>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function usePatchLeaveBalance() {
  const queryClient = useQueryClient()

  return useMutation<LeaveBalanceResponse, HrApiError, { employeeId: string; data: PatchLeaveBalancePayload }>({
    mutationFn: async ({ employeeId, data }) => {
      const response = await fetchWithAuth(`${HR_API}/employees/${employeeId}/leave-balance`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      return parseHrResponse<LeaveBalanceResponse>(response)
    },
    onSuccess: () => invalidateLeaveQueries(queryClient),
  })
}

export function useEmployeeWorkSchedule(employeeId: string | null) {
  return useQuery<EmployeeWorkScheduleResponse, HrApiError>({
    queryKey: hrKeys.workSchedule(employeeId ?? 'none'),
    queryFn: async () => {
      if (!employeeId) {
        throw new Error('Employee ID is required to fetch work schedule')
      }

      const response = await fetchWithAuth(`${HR_API}/employees/${employeeId}/work-schedule`)
      return parseHrResponse<EmployeeWorkScheduleResponse>(response)
    },
    enabled: Boolean(employeeId),
  })
}

export function useCreateWorkSchedule(employeeId: string) {
  const queryClient = useQueryClient()

  return useMutation<EmployeeWorkScheduleVersion, HrApiError, CreateEmployeeWorkSchedulePayload>({
    mutationFn: async (payload) => {
      const response = await fetchWithAuth(`${HR_API}/employees/${employeeId}/work-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      return parseHrResponse<EmployeeWorkScheduleVersion>(response)
    },
    onSuccess: () => invalidateWorkScheduleQueries(queryClient, employeeId),
  })
}

export function useWorkScheduleLeavePreview(
  employeeId: string,
  payload: CreateEmployeeWorkSchedulePayload | null,
  scheduleId?: string | null,
) {
  return useQuery<WorkScheduleLeavePreview, HrApiError>({
    queryKey: hrKeys.workScheduleLeavePreview(employeeId, payload, scheduleId),
    queryFn: async () => {
      const search = new URLSearchParams()
      addQueryParameter(search, 'scheduleId', scheduleId)
      const response = await fetchWithAuth(
        withQuery(`${HR_API}/employees/${employeeId}/work-schedule/leave-preview`, search),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      return parseHrResponse<WorkScheduleLeavePreview>(response)
    },
    enabled: payload !== null,
  })
}

export function useUpdateWorkSchedule(employeeId: string) {
  const queryClient = useQueryClient()

  return useMutation<
    EmployeeWorkScheduleVersion,
    HrApiError,
    { scheduleId: string; data: UpdateEmployeeWorkSchedulePayload }
  >({
    mutationFn: async ({ scheduleId, data }) => {
      const response = await fetchWithAuth(
        `${HR_API}/employees/${employeeId}/work-schedule/${scheduleId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      )
      return parseHrResponse<EmployeeWorkScheduleVersion>(response)
    },
    onSuccess: () => invalidateWorkScheduleQueries(queryClient, employeeId),
  })
}

export function useDeleteWorkSchedule(employeeId: string) {
  const queryClient = useQueryClient()

  return useMutation<void, HrApiError, string>({
    mutationKey: ['hr', 'work-schedule', 'delete'],
    mutationFn: async (scheduleId) => {
      const response = await fetchWithAuth(
        `${HR_API}/employees/${employeeId}/work-schedule/${scheduleId}`,
        { method: 'DELETE' },
      )
      if (!response.ok) await parseHrResponse<unknown>(response)
    },
    onSuccess: () => invalidateWorkScheduleQueries(queryClient, employeeId),
  })
}
