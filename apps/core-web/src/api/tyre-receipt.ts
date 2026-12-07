import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'

export type TyreReceiptResponse = components['schemas']['TyreReceiptResponseDto']

function receiptUrl(tyreSetId: string, eventId: string): string {
  return `/api/tyre-sets/${tyreSetId}/events/${eventId}/receipt`
}

/** Idempotent: `PENDING` means the PDF worker is still running, ask again. */
export async function requestTyreReceipt(tyreSetId: string, eventId: string): Promise<TyreReceiptResponse> {
  const response = await fetchWithAuth(receiptUrl(tyreSetId, eventId), { method: 'POST' })
  if (!response.ok) await throwHttpError(response, 'Failed to generate receipt')
  return response.json()
}

/** Name and PNG only: no stroke data leaves the browser. */
export async function uploadTyreReceiptSignature(
  tyreSetId: string,
  eventId: string,
  input: { signerName: string; png: Blob },
): Promise<components['schemas']['TyreReceiptSignatureResponseDto']> {
  const form = new FormData()
  form.append('signerName', input.signerName)
  form.append('signature', input.png, 'signature.png')
  const response = await fetchWithAuth(`${receiptUrl(tyreSetId, eventId)}/signature`, { method: 'POST', body: form })
  if (!response.ok) await throwHttpError(response, 'Failed to save signature')
  return response.json()
}

export async function downloadTyreReceiptPdf(tyreSetId: string, eventId: string): Promise<Blob> {
  const response = await fetchWithAuth(receiptUrl(tyreSetId, eventId), {
    headers: { Accept: 'application/pdf' },
    cache: 'no-store',
  })
  if (!response.ok) await throwHttpError(response, 'Failed to download receipt')
  return response.blob()
}
