import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import { consentKeys } from '@/api/customer-consent'
import { customerKeys } from '@/api/customers'
import type { SignatureOptions } from '@/api/estimate-signature'
import type { components } from '@/api/generated/openapi'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'

export type PrivacyControllerState = components['schemas']['PrivacyDeclarationControllerStateDto']
export type PrivacyReceipt = components['schemas']['PrivacyNoticeReceiptDto']
export type PrivacyRequest = components['schemas']['PrivacyDeclarationRequestDto']
export type PrivacyDeclarations = components['schemas']['PrivacyDeclarationsResponseDto']
export type PrivacySignatureInput = components['schemas']['CreatePrivacyDeclarationSignatureRequestDto']

/** Under the consent keys, so a consent refresh and a `signature_request` realtime event reload them too. */
export const privacyDeclarationKeys = {
  all: [...consentKeys.all, 'privacy-declarations'] as const,
  customer: (customerId: string) => [...consentKeys.all, 'privacy-declarations', customerId] as const,
  options: (customerId: string, controllerId: string) =>
    [...consentKeys.all, 'privacy-declarations', customerId, 'options', controllerId] as const,
}

const customerApi = (customerId: string) => `/api/customers/${customerId}/privacy-declarations`

async function readJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) await throwHttpError(response, fallbackMessage)
  return (await response.json()) as T
}

export type PrivacyDocument = { kind: 'template'; controllerId: string } | { kind: 'paper'; receiptId: string }

/** The bytes of the printable declaration or of a stored paper signature. */
export async function fetchPrivacyDocument(customerId: string, document: PrivacyDocument): Promise<Blob> {
  const path =
    document.kind === 'template'
      ? `template-pdf?controller_legal_entity_id=${encodeURIComponent(document.controllerId)}`
      : `receipts/${encodeURIComponent(document.receiptId)}/document`
  const response = await fetchWithAuth(`${customerApi(customerId)}/${path}`)
  if (!response.ok) await throwHttpError(response, i18n.t('customers:privacy.errors.generic'))
  return response.blob()
}

/** Receipts, requests and the "Neue Fassung offen" state of every controller the member may read. */
export function usePrivacyDeclarations(customerId: string, enabled: boolean) {
  return useQuery({
    queryKey: privacyDeclarationKeys.customer(customerId),
    queryFn: async () =>
      (await readJson<PrivacyDeclarations>(await fetchWithAuth(customerApi(customerId)), 'Datenschutzerklärung konnte nicht geladen werden.'))
        .controllers,
    enabled: enabled && Boolean(customerId),
  })
}

async function fetchPrivacyOptions(customerId: string, controllerId: string): Promise<SignatureOptions> {
  return readJson<SignatureOptions>(
    await fetchWithAuth(`${customerApi(customerId)}/signature-options?controller_legal_entity_id=${encodeURIComponent(controllerId)}`),
    'autosign-Optionen konnten nicht geladen werden.',
  )
}

export type PrivacyCommand =
  | { type: 'create'; customerId: string; body: PrivacySignatureInput }
  | { type: 'refresh'; requestId: string }
  | { type: 'withdraw'; requestId: string }
  | { type: 'paper'; customerId: string; body: FormData }

function runPrivacyCommand(command: PrivacyCommand): Promise<Response> {
  if (command.type === 'create') {
    return fetchWithAuth(`${customerApi(command.customerId)}/signature-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(command.body),
    })
  }
  if (command.type === 'paper') {
    return fetchWithAuth(`${customerApi(command.customerId)}/paper`, { method: 'POST', body: command.body })
  }
  return fetchWithAuth(`/api/signature-requests/${command.requestId}/${command.type}`, { method: 'POST' })
}

/** One mutation for every request action of the card; afterwards the consent family and the customer read again. */
export function usePrivacyCommand(customerId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...privacyDeclarationKeys.all, 'command'],
    mutationFn: async (command: PrivacyCommand) =>
      readJson<unknown>(await runPrivacyCommand(command), 'Aktion konnte nicht ausgeführt werden.'),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: consentKeys.all }),
        queryClient.invalidateQueries({ queryKey: customerKeys.detail(customerId) }),
      ])
    },
  })
}

/** The signing options of every controller card, keyed by controller; read only for members who may request. */
export function usePrivacySignatureOptionsByController(customerId: string, controllerIds: readonly string[], enabled: boolean) {
  return useQueries({
    queries: controllerIds.map((controllerId) => ({
      queryKey: privacyDeclarationKeys.options(customerId, controllerId),
      queryFn: () => fetchPrivacyOptions(customerId, controllerId),
      enabled: enabled && Boolean(customerId),
    })),
    combine: (results) => new Map(controllerIds.map((id, index) => [id, results[index]?.data ?? null] as const)),
  })
}
