import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { consentKeys } from './customer-consent'
import { customerKeys } from './customers'

export type MarketingBlockState = {
  active: boolean
  origin: 'IMPORT' | 'PERSON' | null
  set_at: string | null
  set_by_name: string | null
  removed_at: string | null
  removed_by_name: string | null
  removal_reason: string | null
  consent_event_id: string | null
}

export type AdvertisingBlockResponse = {
  customer_id: string
  mail_stop: MarketingBlockState
  privacy_objection: MarketingBlockState
}

export type BlockFlag = 'mail_stop' | 'privacy_objection'

export type BlockRemoval = { reason?: string; consent_event_id?: string }

// Written out per route so that api:routes:check can match each one.
const REMOVE_URLS: Record<BlockFlag, (customerId: string) => string> = {
  mail_stop: (customerId) => `/api/customers/${customerId}/advertising-block/remove`,
  privacy_objection: (customerId) => `/api/customers/${customerId}/privacy-objection/remove`,
}

export function advertisingBlockQuery(customerId: string) {
  return queryOptions({
    queryKey: consentKeys.advertisingBlock(customerId),
    queryFn: () =>
      fetchJsonWithAuth<AdvertisingBlockResponse>(
        `/api/customers/${customerId}/advertising-block`,
        'Failed to load advertising block',
      ),
  })
}

export function useAdvertisingBlock(customerId: string, enabled = true) {
  return useQuery({ ...advertisingBlockQuery(customerId), enabled })
}

function useBlockMutation<TInput>(customerId: string, request: (input: TInput) => [string, object | undefined]) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['customer-advertising-block', 'write'],
    mutationFn: (input: TInput) => {
      const [url, body] = request(input)
      return fetchJsonWithAuth<AdvertisingBlockResponse>(
        url,
        'Failed to save advertising block',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) },
      )
    },
    // A refused removal means the shown state is old (for example a revoked consent): read it again.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: consentKeys.advertisingBlock(customerId) })
    },
    onSuccess: (state) => {
      queryClient.setQueryData(consentKeys.advertisingBlock(customerId), state)
      for (const queryKey of [
        consentKeys.preferencesCustomer(customerId),
        customerKeys.detail(customerId),
        customerKeys.lists(),
        customerKeys.cursorLists(),
        customerKeys.cappedCounts(),
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}

export function useSetAdvertisingBlock(customerId: string) {
  return useBlockMutation<void>(customerId, () => [`/api/customers/${customerId}/advertising-block`, undefined])
}

export function useRemoveAdvertisingBlock(customerId: string, flag: BlockFlag) {
  return useBlockMutation<BlockRemoval>(customerId, (removal) => [REMOVE_URLS[flag](customerId), removal])
}
