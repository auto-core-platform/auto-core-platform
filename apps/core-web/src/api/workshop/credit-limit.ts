import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import { WORKSHOP_API, parseErrorResponse } from './request'

export type WorkshopCreditLimitCheck = components['schemas']['WorkshopCreditLimitCheckDto']

export async function fetchWorkshopCreditLimit(orderId: string): Promise<WorkshopCreditLimitCheck> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/credit-limit`)
  if (!response.ok) throw await parseErrorResponse(response, 'Failed to check the credit limit')
  const check: Partial<WorkshopCreditLimitCheck> = await response.json()
  return { payers: check.payers ?? [] }
}

export async function confirmWorkshopCreditLimit(orderId: string, reason: string): Promise<WorkshopCreditLimitCheck> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/credit-limit/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!response.ok) throw await parseErrorResponse(response, 'Failed to confirm the credit limit')
  return response.json()
}
