import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { triggerBlobDownload } from '@/lib/download'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { vehicleStockKeys } from './vehicle-stock'
import type { components } from './generated/openapi'

export type TradeInValueState = components['schemas']['TradeInValueStateDto']
export type TradeInFacts = components['schemas']['TradeInFactsDto']
export type TradeInRevaluation = components['schemas']['TradeInRevaluationDto']
export type TradeInLoanSplit = components['schemas']['TradeInLoanSplitDto']

const base = (saleId: string) => `/api/vehicle-sales/${encodeURIComponent(saleId)}/trade-in-value`

/** Under `vehicleStockKeys.all`, so a change of the sale or its trade-in reloads it. */
const stateKey = (saleId: string) => [...vehicleStockKeys.all, 'trade-in-value', saleId] as const

async function readState(response: Response, fallback: string): Promise<TradeInValueState> {
  if (!response.ok) await throwHttpError(response, fallback)
  return response.json() as Promise<TradeInValueState>
}

export function useTradeInValueState(saleId: string) {
  return useQuery({
    queryKey: stateKey(saleId),
    queryFn: async () =>
      readState(await fetchWithAuth(base(saleId)), i18n.t('vehicleStock:tradeInValue.loadFailed')),
    staleTime: 0,
  })
}

type Request = { path: string; method: 'POST' | 'PUT'; body: FormData | object }

function useTradeInValueMutation<TInput>(saleId: string, toRequest: (input: TInput) => Request, name: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleStockKeys.all, 'trade-in-value', name],
    mutationFn: async (input: TInput) => {
      const { path, method, body } = toRequest(input)
      const json = !(body instanceof FormData)
      const response = await fetchWithAuth(`${base(saleId)}/${path}`, {
        method,
        ...(json ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { body }),
      })
      return readState(response, i18n.t('vehicleStock:tradeInValue.saveFailed'))
    },
    onSuccess: (state) => {
      queryClient.setQueryData(stateKey(saleId), state)
      return queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}

export function useSaveTradeInArrival(saleId: string) {
  return useTradeInValueMutation<{ mileage: number; condition?: string }>(
    saleId,
    (body) => ({ path: 'arrival', method: 'PUT', body }),
    'arrival',
  )
}

export function useProposeTradeInValue(saleId: string) {
  return useTradeInValueMutation<{ newValue: string; reason: string; photos: File[] }>(
    saleId,
    ({ newValue, reason, photos }) => {
      const body = new FormData()
      body.append('new_value', newValue)
      body.append('reason', reason)
      for (const photo of photos) body.append('photos', photo, photo.name)
      return { path: 'proposals', method: 'POST', body }
    },
    'propose',
  )
}

export function useSignTradeInValue(saleId: string) {
  return useTradeInValueMutation<{ revaluationId: string; signature: File }>(
    saleId,
    ({ revaluationId, signature }) => {
      const body = new FormData()
      body.append('signature', signature, signature.name)
      return { path: `proposals/${encodeURIComponent(revaluationId)}/signature`, method: 'POST', body }
    },
    'sign',
  )
}

export function useTakeOutTradeIn(saleId: string) {
  return useTradeInValueMutation<string>(
    saleId,
    (reason) => ({ path: 'take-out', method: 'POST', body: { reason } }),
    'take-out',
  )
}

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
}

async function downloadBlob(path: string, filename: (blob: Blob) => string) {
  const response = await fetchWithAuth(path, { cache: 'no-store' })
  if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:tradeInValue.downloadFailed'))
  const blob = await response.blob()
  triggerBlobDownload(blob, filename(blob))
}

/** A stored photo (`file` = its number) or the signature of one revaluation. */
export function downloadTradeInValueFile(saleId: string, revaluationId: string, file: string, name: string) {
  return downloadBlob(
    `${base(saleId)}/revaluations/${encodeURIComponent(revaluationId)}/files/${encodeURIComponent(file)}`,
    (blob) => `${name}.${EXTENSIONS[blob.type] ?? 'bin'}`,
  )
}

export function downloadTradeInStatement(saleId: string, name: string) {
  return downloadBlob(`${base(saleId)}/statement/pdf`, () => `${name}.pdf`)
}
