import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { workshopEstimateKeys } from '@/api/workshop-estimates'
import { throwHttpError } from '@/lib/error-utils'

export type SignatureRequest = components['schemas']['SignatureRequestResponseDto']
export type SignatureRequestDetail = components['schemas']['SignatureRequestDetailResponseDto']
export type SignatureOptions = components['schemas']['EstimateSignatureOptionsDto']
export type SignatureInput = components['schemas']['EstimateSignatureInputDto']

const WORKSHOP_API = '/api/workshop'
const SIGNATURE_API = '/api/signature-requests'

/** Under the estimate keys, so a `signature_request` realtime event (it reloads the workshop family) refreshes them. */
export const estimateSignatureKeys = {
  requests: (versionId: string) => [...workshopEstimateKeys.all, 'signature-requests', versionId] as const,
  allOptions: () => [...workshopEstimateKeys.all, 'signature-options'] as const,
  options: (versionId: string) => [...estimateSignatureKeys.allOptions(), versionId] as const,
  detail: (requestId: string) => [...workshopEstimateKeys.all, 'signature-detail', requestId] as const,
}

async function readJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) await throwHttpError(response, fallbackMessage)
  return (await response.json()) as T
}

const postJson = (path: string, body?: unknown, headers?: Record<string, string>) =>
  fetchWithAuth(path, {
    method: 'POST',
    ...(body === undefined ? { headers } : { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
  })

async function fetchSignatureRequests(versionId: string): Promise<SignatureRequest[]> {
  return readJson<SignatureRequest[]>(
    await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/signature-requests`),
    'Signaturanfragen konnten nicht geladen werden.',
  )
}

/** The requests of one version, newest first. */
export function useSignatureRequests(versionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: estimateSignatureKeys.requests(versionId ?? ''),
    queryFn: () => fetchSignatureRequests(versionId ?? ''),
    enabled: enabled && Boolean(versionId),
  })
}

/** The requests of several versions (the history of the card); each is the same cache entry as the single read. */
export function useSignatureRequestsOfVersions(versionIds: readonly string[], enabled: boolean) {
  return useQueries({
    queries: versionIds.map((versionId) => ({
      queryKey: estimateSignatureKeys.requests(versionId),
      queryFn: () => fetchSignatureRequests(versionId),
      enabled,
    })),
    combine: (results) => ({
      byVersion: new Map(versionIds.map((id, index) => [id, results[index]?.data ?? []] as const)),
      isLoading: results.some((result) => result.isLoading),
    }),
  })
}

/** Tablets, default tablet and customer email flag; needs the signature permission, so it is read only with it. */
export function useSignatureOptions(versionId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: estimateSignatureKeys.options(versionId ?? ''),
    queryFn: async () =>
      readJson<SignatureOptions>(
        await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/signature-options`),
        'autosign-Optionen konnten nicht geladen werden.',
      ),
    enabled: enabled && Boolean(versionId),
  })
}

/** "Nachweis": read while the dialog is open, never kept afterwards. */
export function useSignatureEvidence(requestId: string | null) {
  return useQuery({
    queryKey: estimateSignatureKeys.detail(requestId ?? ''),
    queryFn: async () =>
      readJson<SignatureRequestDetail>(
        await fetchWithAuth(`${SIGNATURE_API}/${requestId}`),
        'Nachweis konnte nicht geladen werden.',
      ),
    enabled: Boolean(requestId),
    gcTime: 0,
  })
}

export type SignatureCommand =
  | { type: 'create'; versionId: string; body: SignatureInput }
  | { type: 'refresh'; requestId: string }
  | { type: 'remind'; requestId: string }
  | { type: 'replace'; requestId: string; body: Partial<SignatureInput> }
  | { type: 'withdraw'; requestId: string }

function runSignatureCommand(command: SignatureCommand): Promise<Response> {
  switch (command.type) {
    case 'create':
      return postJson(`${WORKSHOP_API}/estimates/${command.versionId}/signature-requests`, command.body)
    case 'refresh':
      return postJson(`${SIGNATURE_API}/${command.requestId}/refresh`)
    case 'remind':
      return postJson(`${SIGNATURE_API}/${command.requestId}/remind`)
    case 'replace':
      return postJson(`${SIGNATURE_API}/${command.requestId}/replace`, command.body)
    case 'withdraw':
      return postJson(`${SIGNATURE_API}/${command.requestId}/withdraw`)
  }
}

/** One mutation for every request action; afterwards the estimate family (card, order, versions) reads again. */
export function useSignatureCommand() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopEstimateKeys.all, 'signature-command'],
    mutationFn: async (command: SignatureCommand) =>
      readJson<unknown>(await runSignatureCommand(command), 'Aktion konnte nicht ausgeführt werden.'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.all }),
  })
}

/** The signing link, in memory only: a POST that no cache keeps and that nothing logs. */
export async function fetchSigningLink(requestId: string): Promise<string> {
  const body = await readJson<{ url: string }>(
    await postJson(`${SIGNATURE_API}/${requestId}/signing-link`),
    'Link konnte nicht angezeigt werden.',
  )
  return body.url
}

/** A short-lived read link to the stored signed PDF. */
export async function fetchSignedDocumentUrl(requestId: string): Promise<string> {
  const body = await readJson<{ url: string }>(
    await fetchWithAuth(`${SIGNATURE_API}/${requestId}/signed-document`),
    'Unterschriebenes PDF konnte nicht geöffnet werden.',
  )
  return body.url
}
