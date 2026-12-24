import { useMutation, useQueryClient } from '@tanstack/react-query'

import { fetchWithAuth } from './client'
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
  })
}
