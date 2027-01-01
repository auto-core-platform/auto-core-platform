import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'

export type WorkshopCreditLimitCheck = components['schemas']['WorkshopCreditLimitCheckDto']

// Not `./request`: this file loads on demand, and sharing that module would add a startup chunk.
const ORDERS_API = '/api/workshop/orders'

export async function fetchWorkshopCreditLimit(orderId: string): Promise<WorkshopCreditLimitCheck> {
  const response = await fetchWithAuth(`${ORDERS_API}/${orderId}/credit-limit`)
  if (!response.ok) throw await parseHttpError(response, 'Failed to check the credit limit')
  const check: Partial<WorkshopCreditLimitCheck> = await response.json()
  return { payers: check.payers ?? [] }
}

export async function confirmWorkshopCreditLimit(orderId: string, reason: string): Promise<WorkshopCreditLimitCheck> {
  const response = await fetchWithAuth(`${ORDERS_API}/${orderId}/credit-limit/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (!response.ok) throw await parseHttpError(response, 'Failed to confirm the credit limit')
  return response.json()
}
