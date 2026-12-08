import { fetchJsonWithAuth } from "./api-error";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'

export type EmployeeRole = components['schemas']['EmployeeRole']
export type Employee = Omit<components['schemas']['EmployeeResponseDto'], 'userId' | 'motherLanguageCode'> & {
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
export type DeleteEmployeeResponse = components['schemas']['EmployeeDeleteResponseDto']

export type ListEmployeesOptions = {
  includeInactive?: boolean
  role?: EmployeeRole
  page?: number
  limit?: number
  /** Walk every page (API caps a page at 100) so long rosters are complete. */
  fetchAll?: boolean
}

export const employeeKeys = {
  all: ['employees'] as const,
  list: (options?: ListEmployeesOptions) => [...employeeKeys.all, 'list', options] as const,
  detail: (id: string) => [...employeeKeys.all, 'detail', id] as const,
}

export function useEmployees(options?: ListEmployeesOptions) {
  return useQuery<{
    data: Employee[];
    meta: EmployeesListResponse["meta"];
  }>({
    queryKey: employeeKeys.list(options),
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
  if (options?.role) params.append('role', options.role)
  if (page !== undefined) params.append('page', String(page))
  if (options?.limit !== undefined) params.append('limit', String(options.limit))
  const query = params.toString()
  return fetchJsonWithAuth<{ data: Employee[]; meta: EmployeesListResponse['meta'] }>(
    query ? `/api/employees?${query}` : "/api/employees",
    "Failed to fetch employees",
  )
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
