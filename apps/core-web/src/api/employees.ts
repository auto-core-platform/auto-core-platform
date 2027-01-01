import { fetchJsonWithAuth } from "./api-error";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'

export type EmployeeRole = components['schemas']['EmployeeRole']
/**
 * The API sends these as null for a colleague when the caller lacks `employee.details.read` (AUT-3057).
 * The screens that show them need that right; shared readers have to accept null (see `leave-employees.ts`).
 */
type LeaveFigure =
  | 'leaveEntitlementMonths'
  | 'annualLeaveMinutes'
  | 'carryoverMinutes'
  | 'remainingLeaveMinutes'
  | 'entitledLeaveMinutes'
  | 'averageWorkdayMinutes'
export type Employee = Omit<
  components['schemas']['EmployeeResponseDto'],
  'userId' | 'motherLanguageCode' | LeaveFigure
> &
  Record<LeaveFigure, number> & {
    userId?: string | null
    motherLanguageCode?: string | null
  }
export type EmployeesListResponse = components['schemas']['EmployeesListResponseDto']
export type CreateEmployeePayload = Omit<components['schemas']['CreateEmployeeDto'], 'motherLanguageCode'> & {
  motherLanguageCode?: string | null
}
export type UpdateEmployeePayload = Omit<
  components['schemas']['UpdateEmployeeDto'],
  'userId' | 'motherLanguageCode'
> & {
  userId?: string | null
  motherLanguageCode?: string | null
}
export type EmployeeProductivity = components['schemas']['EmployeeProductivityResponseDto']
export type SetEmployeeProductivityPayload = components['schemas']['SetEmployeeProductivityDto']
export type EmployeeOpenOrders = components['schemas']['EmployeeOpenOrdersResponseDto']
export type DeleteEmployeeResponse = components['schemas']['EmployeeDeleteResponseDto']

export type ListEmployeesOptions = {
  includeInactive?: boolean
  /** Only people whose HR data the user may see (own sites): for screens that show or change it (AUT-4928). */
  ownSites?: boolean
  role?: EmployeeRole
  page?: number
  limit?: number
  /** Walk every page (API caps a page at 100) so long rosters are complete. */
  fetchAll?: boolean
  /** Skip the request (e.g. while a dialog that needs the list is closed). */
  enabled?: boolean
}

export const employeeKeys = {
  all: ['employees'] as const,
  // `enabled` only gates the request, so it stays out of the key and dialogs share the cached list.
  list: (options?: ListEmployeesOptions) =>
    [...employeeKeys.all, 'list', options && { ...options, enabled: undefined }] as const,
  detail: (id: string) => [...employeeKeys.all, 'detail', id] as const,
  openOrders: (id: string) => [...employeeKeys.all, 'open-orders', id] as const,
  productivity: (id: string) => [...employeeKeys.all, 'productivity', id] as const,
}

export function useEmployees(options?: ListEmployeesOptions) {
  return useQuery<{
    data: Employee[];
    meta: EmployeesListResponse["meta"];
  }>({
    queryKey: employeeKeys.list(options),
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      const fetchPage = (page: number | undefined) => fetchEmployeePage(options, page)
      const first = await fetchPage(options?.page)
      if (!options?.fetchAll) return first
      const pages = [first]
      for (let page = first.meta.page + 1; page <= first.meta.totalPages; page += 1) {
        pages.push(await fetchPage(page))
      }
      return { data: pages.flatMap((entry) => entry.data), meta: first.meta }
    },
  });
}

function fetchEmployeePage(options: ListEmployeesOptions | undefined, page: number | undefined) {
  const params = new URLSearchParams()
  if (options?.includeInactive !== undefined) params.append('includeInactive', String(options.includeInactive))
  if (options?.ownSites) params.append('ownSites', 'true')
  if (options?.role) params.append('role', options.role)
  if (page !== undefined) params.append('page', String(page))
  if (options?.limit !== undefined) params.append('limit', String(options.limit))
  const query = params.toString()
  return fetchJsonWithAuth<{ data: Employee[]; meta: EmployeesListResponse['meta'] }>(
    query ? `/api/employees?${query}` : "/api/employees",
    "Failed to fetch employees",
  )
}

export function useEmployeeOpenOrders(id: string | null) {
  return useQuery<EmployeeOpenOrders>({
    queryKey: employeeKeys.openOrders(id ?? ''),
    enabled: id !== null,
    gcTime: 0,
    queryFn: () =>
      fetchJsonWithAuth<EmployeeOpenOrders>(
        `/api/employees/${id}/open-orders`,
        'Failed to fetch open orders',
      ),
  })
}

export function useCreateEmployee() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: CreateEmployeePayload) => {
      return fetchJsonWithAuth<Employee>(
        "/api/employees",
        "Failed to create employee",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: employeeKeys.all })
    },
  });
}

export function useUpdateEmployee() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      data,
    }: {
      id: string;
      data: UpdateEmployeePayload;
    }) => {
      return fetchJsonWithAuth<Employee>(
        `/api/employees/${id}`,
        "Failed to update employee",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
    },
    // Returned so mutateAsync resolves only after the refetch (detail views read the fresh list).
    onSuccess: async (employee) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
        queryClient.invalidateQueries({ queryKey: employeeKeys.detail(employee.id) }),
      ])
    },
  });
}

export function useDeleteEmployee() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: string) => {
      return fetchJsonWithAuth<DeleteEmployeeResponse>(
        `/api/employees/${id}`,
        "Failed to delete employee",
        {
          method: "DELETE",
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: employeeKeys.all })
    },
  });
}

export function useEmployeeProductivity(id: string) {
  return useQuery<EmployeeProductivity>({
    queryKey: employeeKeys.productivity(id),
    queryFn: () =>
      fetchJsonWithAuth<EmployeeProductivity>(`/api/employees/${id}/productivity`, 'Failed to fetch productivity'),
  })
}

export function useSetEmployeeProductivity(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['employees', 'productivity', 'set'],
    mutationFn: (payload: SetEmployeeProductivityPayload) =>
      fetchJsonWithAuth<EmployeeProductivity>(`/api/employees/${id}/productivity`, 'Failed to save productivity', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => queryClient.setQueryData(employeeKeys.productivity(id), data),
  })
}
