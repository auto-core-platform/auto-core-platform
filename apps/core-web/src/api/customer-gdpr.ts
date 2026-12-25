import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fetchWithAuth } from './client'
import { consentKeys } from './customer-consent'
import { customerKeys } from './customers'
import { throwApiResponseError } from './api-error'
import { EXPORT_REQUEST_TIMEOUT_MS } from './request-timeout'
import type { components } from './generated/openapi'

export type CustomerDataPackage = 'art15-export' | 'art20-export'

export async function fetchCustomerDataPackage(customerId: string, kind: CustomerDataPackage): Promise<Blob> {
  const response = await fetchWithAuth(`/api/customers/${customerId}/${kind}`, { timeoutMs: EXPORT_REQUEST_TIMEOUT_MS })
  if (!response.ok) await throwApiResponseError(response, `Customer ${kind} failed`)
  return response.blob()
}

/** `already_erased`: a second erasure changes nothing (AUT-2665). */
export type CustomerEraseResult = { already_erased: boolean }

export function useEraseCustomer(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...customerKeys.all, 'erase', customerId],
    mutationFn: async (body: components['schemas']['EraseCustomerDto']): Promise<CustomerEraseResult> => {
      const response = await fetchWithAuth(`/api/customers/${customerId}/erase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwApiResponseError(response, 'Customer erasure failed')
      return response.json() as Promise<CustomerEraseResult>
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: customerKeys.all }),
    // A refusal means the list on screen is out of date.
    onError: () => void queryClient.invalidateQueries({ queryKey: customerKeys.erasureStatus(customerId) }),
  })
}

export type CustomerErasureStatus = components['schemas']['CustomerErasureStatusDto']
export type CustomerErasureBlockerItem = components['schemas']['ErasureBlockerItemDto']

/** What still blocks the erasure, and the state of a recorded request (AUT-2819). */
export function useCustomerErasureStatus(customerId: string, enabled = true) {
  return useQuery({
    queryKey: customerKeys.erasureStatus(customerId),
    enabled,
    queryFn: async (): Promise<CustomerErasureStatus> => {
      const response = await fetchWithAuth(`/api/customers/${customerId}/erasure-status`)
      if (!response.ok) await throwApiResponseError(response, 'Customer erasure status failed')
      return response.json() as Promise<CustomerErasureStatus>
    },
  })
}

/** Records the request ("Löschung vormerken"): stores the date of receipt and locks marketing. */
export function useRequestCustomerErasure(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...customerKeys.all, 'erase-request', customerId],
    mutationFn: async (receivedOn: string): Promise<CustomerErasureStatus> => {
      const response = await fetchWithAuth(`/api/customers/${customerId}/erase-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receivedOn }),
      })
      if (!response.ok) await throwApiResponseError(response, 'Customer erasure request failed')
      return response.json() as Promise<CustomerErasureStatus>
    },
    // The advertising block changes with it.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: consentKeys.advertisingBlock(customerId) })
      return queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) })
    },
  })
}

export function useCompleteErasureResponse(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...customerKeys.all, 'erasure-response-complete', customerId],
    mutationFn: async (): Promise<CustomerErasureStatus> => {
      const response = await fetchWithAuth(`/api/customers/${customerId}/erasure-response-complete`, { method: 'POST' })
      if (!response.ok) await throwApiResponseError(response, 'Customer erasure reply failed')
      return response.json() as Promise<CustomerErasureStatus>
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: customerKeys.erasureStatus(customerId) }),
  })
}
