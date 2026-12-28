import { useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vendorKeys } from './vendor-keys'

export type VendorArticleInput = components['schemas']['UpdateVendorArticleDto']

async function request(url: string, method: string, body?: unknown): Promise<void> {
  const res = await fetchWithAuth(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) await throwHttpError(res, i18n.t('finance:vendorArticles.requestFailed'))
}

/** AUT-3712: assign, change and remove a supplier's article by hand. */
export function useVendorArticleMutations(vendorId: string) {
  const queryClient = useQueryClient()
  const api = `/api/vendors/${vendorId}/articles`
  /** The detail too: its linked-records count decides whether the vendor may be deleted. */
  const onSettled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: vendorKeys.articles(vendorId) }),
      queryClient.invalidateQueries({ queryKey: vendorKeys.detail(vendorId) }),
    ])
  return {
    create: useMutation({
      mutationKey: [...vendorKeys.all, 'article-create'],
      mutationFn: (body: components['schemas']['CreateVendorArticleDto']) => request(api, 'POST', body),
      onSettled,
    }),
    update: useMutation({
      mutationKey: [...vendorKeys.all, 'article-update'],
      mutationFn: ({ id, body }: { id: string; body: VendorArticleInput }) => request(`${api}/${id}`, 'PATCH', body),
      onSettled,
    }),
    remove: useMutation({
      mutationKey: [...vendorKeys.all, 'article-remove'],
      mutationFn: (id: string) => request(`${api}/${id}`, 'DELETE'),
      onSettled,
    }),
  }
}
