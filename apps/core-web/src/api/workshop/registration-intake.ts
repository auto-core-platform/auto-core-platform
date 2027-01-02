import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from '../client'
import type { CreateWorkshopOrderPayload, RegisterIntakePayload } from '../types'
import type { components } from '../generated/openapi'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'
import { withCreditLimitReason } from '@/features/workshop/credit-limit'

export const useRegisterIntake = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: RegisterIntakePayload) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('quickRegister.error', { ns: 'workshop' }))
      return response.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}

export type RegistrationIntakeDetail = {
  id: string
  state: string
  appliedCustomerId?: string | null
  appliedVehicleId?: string | null
  failureCode?: string | null
  evidence?: {
    documentKind: string
    warnings: string[]
    fields: Record<
      string,
      {
        raw: string | null
        normalized: string | number | { firstName: string; lastName: string } | null
        uncertainty: number | null
        cycle?: string | null
      }
    >
  }
  matchSnapshot?: {
    cases: string[]
    customers: { id: string; firstName: string; lastName: string }[]
    vehicles: {
      id: string
      vin: string | null
      plate: string | null
      customerId: string | null
    }[]
  }
  appliedWorkshopOrderId?: string | null
}

export const registrationIntakeKeys = {
  availability: () => [...workshopKeys.all, 'registration-intake', 'availability'] as const,
  detail: (id: string) => [...workshopKeys.all, 'registration-intake', id] as const,
}

async function parseWorkshopApiError(response: Response, fallback: string): Promise<Error> {
  return parseHttpError(response, fallback)
}

export function useCreateRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: {
      files: File[]
      sides: ('FRONT' | 'BACK')[]
      idempotencyKey: string
    }) => {
      const body = new FormData()
      for (const side of payload.sides) {
        body.append('sides', side)
      }
      for (const file of payload.files) {
        body.append('files', file)
      }
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes`, {
        method: 'POST',
        headers: { 'Idempotency-Key': payload.idempotencyKey },
        body,
      })
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to upload registration document')
      }
      return response.json() as Promise<RegistrationIntakeDetail>
    },
    onSuccess: (data) => {
      queryClient.setQueryData(registrationIntakeKeys.detail(data.id), data)
    },
  })
}

export function useRegistrationIntake(id: string | null) {
  return useQuery<RegistrationIntakeDetail>({
    queryKey: registrationIntakeKeys.detail(id ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}`)
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to load registration intake')
      }
      return response.json()
    },
    enabled: Boolean(id),
  })
}

/** False without an extraction provider; the upload is then not offered (AUT-3644). */
export function useRegistrationUploadAvailability(enabled: boolean) {
  return useQuery({
    queryKey: registrationIntakeKeys.availability(),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/availability`)
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to load upload availability')
      }
      return response.json() as Promise<components['schemas']['RegistrationIntakeAvailabilityDto']>
    },
    enabled,
    staleTime: 5 * 60_000,
  })
}

export function useApplyRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payload: { id: string; body: Record<string, unknown> }) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/registration-intakes/${payload.id}/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload.body),
        },
      )
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to confirm registration intake')
      }
      return response.json() as Promise<{ cleared_custom_fields?: components['schemas']['ClearedCustomFieldDto'][] }>
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(variables.id) })
    },
  })
}

export function useRegistrationIntakeOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      ...values
    }: { id: string } & Omit<CreateWorkshopOrderPayload, 'customerId' | 'vehicleId'>) =>
      withCreditLimitReason(async (credit) => {
        const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}/order`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...values, ...credit }),
        })
        if (!response.ok) {
          throw await parseWorkshopApiError(response, 'Failed to create workshop order')
        }
        return response.json() as Promise<{ workshopOrderId: string; pickerlTaskSkipped?: boolean }>
      }),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: workshopKeys.orderCursorLists() })
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      queryClient.setQueryData(
        registrationIntakeKeys.detail(variables.id),
        (prev: RegistrationIntakeDetail | undefined) =>
          prev
            ? { ...prev, appliedWorkshopOrderId: data.workshopOrderId }
            : prev,
      )
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(variables.id) })
      queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      // AUT-4465: the order can be an accepted appointment and the answer holds only its id. A stored copy nobody
      // shows is dropped, a shown one is loaded again before the dialog moves on.
      const orderKey = workshopKeys.order(data.workshopOrderId)
      queryClient.removeQueries({ queryKey: orderKey, type: 'inactive' })
      return queryClient.invalidateQueries({ queryKey: orderKey })
    },
  })
}

export function useAbortRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}/abort`, {
        method: 'POST',
      })
      if (!response.ok) {
        throw await parseWorkshopApiError(response, 'Failed to abort registration intake')
      }
      return response.json()
    },
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: registrationIntakeKeys.detail(id) })
    },
  })
}

export function useDeleteRegistrationIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/registration-intakes/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok && response.status !== 204) {
        throw await parseWorkshopApiError(response, 'Failed to delete registration intake')
      }
    },
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: registrationIntakeKeys.detail(id) })
    },
  })
}
