import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { triggerBlobDownload } from '@/lib/download'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type GermanExportOverview = components['schemas']['GermanExportOverviewDto']
export type GermanExportFile = components['schemas']['GermanArchiveDto']
export type GermanClosingTransfer = components['schemas']['GermanClosingTransferDto']

/** While the provider prepares a file, the list is asked for again this often. */
const PREPARING_REFRESH_MS = 15_000

const key = (siteId: string) => ['cash-register-exports', siteId] as const
const path = (siteId: string) => `/api/sites/${siteId}/cash-register-exports`

async function post(url: string, body: unknown, failed: string): Promise<GermanExportOverview> {
  const response = await fetchWithAuth(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, failed)
  return response.json()
}

/** The first page as the answer of a change: older pages are loaded again on request. */
const firstPage = (overview: GermanExportOverview): InfiniteData<GermanExportOverview, string> => ({
  pages: [overview],
  pageParams: [''],
})

/** Closings and failures come with the first page; the files of all loaded pages are one list. */
const joined = ({ pages }: InfiniteData<GermanExportOverview, string>): GermanExportOverview => ({
  ...pages[0],
  files: pages.flatMap((page) => page.files),
})

/** Germany: export files and closings the export service does not have yet (AUT-4495). */
export function useGermanExports(siteId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: key(siteId),
    enabled,
    initialPageParam: '',
    queryFn: async ({ pageParam }): Promise<GermanExportOverview> => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''
      const response = await fetchWithAuth(`${path(siteId)}${query}`)
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.taxExport.loadFailed'))
      return response.json()
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: joined,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.files.some((file) => file.state === 'REQUESTED' && !file.failure))
        ? PREPARING_REFRESH_MS
        : false,
  })
}

export function useCreateGermanExport(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-register-exports', 'create'],
    mutationFn: (period: { from: string; to: string }) =>
      post(path(siteId), period, i18n.t('settings:cashRegisters.taxExport.createFailed')),
    onSuccess: (overview) => queryClient.setQueryData(key(siteId), firstPage(overview)),
  })
}

export function useResendClosing(siteId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['cash-register-exports', 'resend'],
    mutationFn: (closingId: string) =>
      post(`${path(siteId)}/closings/${closingId}/resend`, {}, i18n.t('settings:cashRegisters.taxExport.resendFailed')),
    onSuccess: (overview) => queryClient.setQueryData(key(siteId), firstPage(overview)),
  })
}

export function useDownloadGermanExport(siteId: string) {
  return useMutation({
    mutationKey: ['cash-register-exports', 'download'],
    mutationFn: async (fileId: string) => {
      const response = await fetchWithAuth(`${path(siteId)}/${fileId}/download`)
      if (!response.ok) await throwHttpError(response, i18n.t('settings:cashRegisters.taxExport.downloadFailed'))
      const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1]
      triggerBlobDownload(await response.blob(), name ?? 'export.tar')
    },
  })
}
