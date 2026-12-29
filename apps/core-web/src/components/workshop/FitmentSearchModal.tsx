import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import {
  fetchExternalCatalogSearch,
  useCatalogAssemblyGroups,
} from '@/api/catalog-external'
import type {
  CatalogAssemblyGroupNode,
  CatalogExternalLaborItem,
  CatalogExternalPartsItem,
  CatalogExternalSearchResponse,
  CatalogProviderOemConcern,
  CatalogSearchConcern,
} from '@/api/types'
import { CatalogSourceBanner } from '@/components/workshop/CatalogSourceBanner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatCurrency } from '@/lib/utils'
import {
  getFallbackDialogCopy,
  toCatalogSourceMetadata,
  type CatalogSourceMetadata,
} from '@/features/workshop/catalog-source-copy'

const SEARCH_DEBOUNCE_MS = 300

type CatalogApiError = Error & { status?: number }

export interface FitmentSearchModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workshopOrderId: string
  taskId: string
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
  isIdentityStale: boolean
  /** False for a VIN that is not 17 characters: no data provider can resolve it (AUT-3647). */
  canResolveIdentity?: boolean
  /** False without a data provider: the stale notice then offers no lookup (AUT-4745). */
  lookupAvailable?: boolean
  onSearchSessionUpdate: (metadata: CatalogSourceMetadata) => void
  onRequestResolveIdentity: () => void
}

interface PendingFallbackState {
  concern: CatalogSearchConcern
  query: string
  fallbackReason: 'EMPTY' | 'ERROR'
}

function flattenAssemblyGroups(
  groups: CatalogAssemblyGroupNode[],
  depth = 0,
): Array<{ id: string; name: string; depth: number }> {
  return groups.flatMap((group) => [
    { id: group.id, name: group.name, depth },
    ...flattenAssemblyGroups(group.children ?? [], depth + 1),
  ])
}

function isPartsItem(
  item: CatalogExternalPartsItem | CatalogExternalLaborItem,
): item is CatalogExternalPartsItem {
  return 'articleNumber' in item
}

/** Why the external search is blocked; the resolve action only where it can succeed. */
type IdentityNoticeProps = { canResolve: boolean; lookupAvailable: boolean; onRequestResolve: () => void }

function IdentityNotice({ canResolve, lookupAvailable, onRequestResolve }: IdentityNoticeProps) {
  const { t } = useTranslation('workshop')
  if (!canResolve) {
    return <div className='border-b px-6 py-3 text-sm text-muted-foreground'>{t('vehicleIdentity.vinNot17')}</div>
  }
  return (
    <div className='border-b bg-warning/10 px-6 py-3 text-sm text-warning'>
      {t('catalog.fitmentModal.identityStale')}
      {lookupAvailable && (
        <Button type='button' variant='link' className='h-auto px-2 text-warning' onClick={onRequestResolve}>
          {t('catalog.fitmentModal.reResolve')}
        </Button>
      )}
    </div>
  )
}

export function FitmentSearchModal({
  open,
  onOpenChange,
  workshopOrderId,
  taskId,
  oemConcernCode,
  isIdentityStale,
  canResolveIdentity = true,
  lookupAvailable = true,
  onSearchSessionUpdate,
  onRequestResolveIdentity,
}: FitmentSearchModalProps) {
  const { t } = useTranslation('workshop')
  const [activeConcern, setActiveConcern] = useState<CatalogSearchConcern>('PARTS')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [partsResult, setPartsResult] = useState<CatalogExternalSearchResponse | null>(null)
  const [laborResult, setLaborResult] = useState<CatalogExternalSearchResponse | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [pendingFallback, setPendingFallback] = useState<PendingFallbackState | null>(null)
  const [identityConflict, setIdentityConflict] = useState(false)
  const searchGenerationRef = useRef(0)

  const { data: assemblyGroupsData, isFetching: isLoadingAssemblyGroups } =
    useCatalogAssemblyGroups(workshopOrderId, open && activeConcern === 'PARTS' && !isIdentityStale)

  const assemblyGroups = useMemo(
    () => flattenAssemblyGroups(assemblyGroupsData?.groups ?? []),
    [assemblyGroupsData?.groups],
  )

  const activeResult = activeConcern === 'PARTS' ? partsResult : laborResult

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim())
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [searchQuery])

  useEffect(() => {
    if (!open) {
      setSearchQuery('')
      setDebouncedQuery('')
      setPartsResult(null)
      setLaborResult(null)
      setPendingFallback(null)
      setIdentityConflict(false)
      setActiveConcern('PARTS')
    }
  }, [open])

  const applySearchResult = useCallback(
    (concern: CatalogSearchConcern, response: CatalogExternalSearchResponse) => {
      if (concern === 'PARTS') {
        setPartsResult(response)
      } else {
        setLaborResult(response)
      }
      onSearchSessionUpdate(toCatalogSourceMetadata(concern, response))
    },
    [onSearchSessionUpdate],
  )

  const clearConcernResult = useCallback((concern: CatalogSearchConcern) => {
    if (concern === 'PARTS') {
      setPartsResult(null)
    } else {
      setLaborResult(null)
    }
  }, [])

  const runSearch = useCallback(
    async (params: {
      concern: CatalogSearchConcern
      query: string
      source?: 'AUTO' | 'AFTERMARKET'
      confirmFallback?: boolean
    }) => {
      if (isIdentityStale) {
        setIdentityConflict(true)
        return
      }

      const generation = ++searchGenerationRef.current
      clearConcernResult(params.concern)
      setPendingFallback(null)
      setIsSearching(true)
      setIdentityConflict(false)
      try {
        const response = await fetchExternalCatalogSearch({
          workshopOrderId,
          taskId,
          concern: params.concern,
          q: params.query,
          source: params.source ?? 'AUTO',
          confirmFallback: params.confirmFallback ?? false,
        })

        if (generation !== searchGenerationRef.current) {
          return
        }

        if (response.fallbackRequired && !params.confirmFallback) {
          clearConcernResult(params.concern)
          const fallbackReason = response.fallbackReason ?? 'EMPTY'
          setPendingFallback({
            concern: params.concern,
            query: params.query,
            fallbackReason,
          })
          return
        }

        applySearchResult(params.concern, response)
      } catch (error: unknown) {
        if (generation !== searchGenerationRef.current) {
          return
        }
        const apiError = error as CatalogApiError
        if (apiError.status === 409) {
          clearConcernResult(params.concern)
          setIdentityConflict(true)
          toast.error(t('catalog.fitmentModal.toastIdentityStale'))
          return
        }
        toast.error(getErrorMessage(error, t('catalog.fitmentModal.toastSearchFailed')))
      } finally {
        if (generation === searchGenerationRef.current) {
          setIsSearching(false)
        }
      }
    },
    [applySearchResult, clearConcernResult, isIdentityStale, taskId, t, workshopOrderId],
  )

  useEffect(() => {
    if (!open || isIdentityStale || debouncedQuery.length === 0) return
    void runSearch({ concern: activeConcern, query: debouncedQuery })
  }, [activeConcern, debouncedQuery, open, isIdentityStale, runSearch])

  async function handleConfirmFallback() {
    if (!pendingFallback) return
    const pending = pendingFallback
    setPendingFallback(null)
    await runSearch({
      concern: pending.concern,
      query: pending.query,
      confirmFallback: true,
    })
  }

  async function handleSearchOtherSource() {
    if (!activeResult || activeResult.sourceUsed !== 'OEM') return
    await runSearch({
      concern: activeConcern,
      query: debouncedQuery,
      source: 'AFTERMARKET',
    })
  }

  function handleAssemblyGroupSelect(groupName: string) {
    setSearchQuery(groupName)
  }

  function handleClearSearch() {
    searchGenerationRef.current += 1
    setIsSearching(false)
    setSearchQuery('')
    setDebouncedQuery('')
    // The query is shared by both tabs, so the other tab's result must go too.
    clearConcernResult('PARTS')
    clearConcernResult('LABOR')
  }

  const canSearchOtherSource =
    activeResult?.sourceUsed === 'OEM' &&
    activeResult.oemStatus === 'HIT' &&
    !isSearching

  const fallbackDialogCopy = pendingFallback
    ? getFallbackDialogCopy(pendingFallback.fallbackReason)
    : null

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined} className='flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl'>
          <DialogHeader className='space-y-3 border-b px-6 py-4'>
            <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
              <div className='space-y-1 pr-8'>
                <DialogTitle>{t('catalog.fitmentModal.title')}</DialogTitle>
              </div>
              <div className='flex shrink-0 items-center gap-2'>
                {canSearchOtherSource && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => void handleSearchOtherSource()}
                    data-testid='search-other-source-button'
                  >
                    {t('catalog.fitmentModal.searchOtherSource')}
                  </Button>
                )}
              </div>
            </div>
            {activeResult && (
              <CatalogSourceBanner
                metadata={toCatalogSourceMetadata(activeConcern, activeResult)}
                oemConcernCode={oemConcernCode}
              />
            )}
          </DialogHeader>

          {(isIdentityStale || identityConflict) && (
            <IdentityNotice
              canResolve={canResolveIdentity}
              lookupAvailable={lookupAvailable}
              onRequestResolve={onRequestResolveIdentity}
            />
          )}

          <Tabs
            value={activeConcern}
            onValueChange={(value) => setActiveConcern(value as CatalogSearchConcern)}
            className='flex min-h-0 flex-1 flex-col'
          >
            <div className='border-b px-6 pt-4'>
              <TabsList>
                <TabsTrigger value='PARTS'>{t('catalog.concern.PARTS')}</TabsTrigger>
                <TabsTrigger value='LABOR'>{t('catalog.concern.LABOR')}</TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value='PARTS' className='mt-0 flex min-h-0 flex-1 flex-col'>
              <FitmentSearchPanel
                concern='PARTS'
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                result={partsResult}
                isSearching={isSearching}
                assemblyGroups={assemblyGroups}
                isLoadingAssemblyGroups={isLoadingAssemblyGroups}
                onAssemblyGroupSelect={handleAssemblyGroupSelect}
                onClearSearch={handleClearSearch}
              />
            </TabsContent>

            <TabsContent value='LABOR' className='mt-0 flex min-h-0 flex-1 flex-col'>
              <FitmentSearchPanel
                concern='LABOR'
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                result={laborResult}
                isSearching={isSearching}
                onClearSearch={handleClearSearch}
              />
            </TabsContent>
          </Tabs>

        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingFallback !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingFallback(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{fallbackDialogCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{fallbackDialogCopy?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmFallback()}>
              {t('catalog.fitmentModal.searchAftermarket')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

interface FitmentSearchPanelProps {
  concern: CatalogSearchConcern
  searchQuery: string
  onSearchQueryChange: (value: string) => void
  result: CatalogExternalSearchResponse | null
  isSearching: boolean
  assemblyGroups?: Array<{ id: string; name: string; depth: number }>
  isLoadingAssemblyGroups?: boolean
  onAssemblyGroupSelect?: (groupName: string) => void
  onClearSearch?: () => void
}

function FitmentSearchPanel({
  concern,
  searchQuery,
  onSearchQueryChange,
  result,
  isSearching,
  assemblyGroups = [],
  isLoadingAssemblyGroups = false,
  onAssemblyGroupSelect,
  onClearSearch,
}: FitmentSearchPanelProps) {
  const { t } = useTranslation('workshop')
  const showAssemblyGroups = concern === 'PARTS'

  return (
    <div className='flex min-h-[420px] flex-1 flex-col lg:flex-row'>
      {showAssemblyGroups && (
        <div className='border-b lg:w-56 lg:border-b-0 lg:border-r'>
          <div className='px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground'>
            {t('catalog.fitmentModal.assemblyGroups')}
          </div>
          <ScrollArea className='h-48 lg:h-[360px]'>
            <div className='space-y-1 px-2 pb-3'>
              {isLoadingAssemblyGroups && (
                <div className='flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground'>
                  <Loader2 className='h-3.5 w-3.5 animate-spin' />
                  {t('catalog.fitmentModal.loadingGroups')}
                </div>
              )}
              {!isLoadingAssemblyGroups && assemblyGroups.length === 0 && (
                <p className='px-2 py-2 text-xs text-muted-foreground'>
                  {t('catalog.fitmentModal.noAssemblyGroups')}
                </p>
              )}
              {assemblyGroups.map((group) => (
                <button
                  key={group.id}
                  type='button'
                  className='block w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent'
                  style={{ paddingLeft: `${8 + group.depth * 12}px` }}
                  onClick={() => onAssemblyGroupSelect?.(group.name)}
                >
                  {group.name}
                </button>
              ))}
            </div>
          </ScrollArea>
        </div>
      )}

      <div className='flex min-h-0 flex-1 flex-col'>
        <div className='border-b px-4 py-3'>
          <div className='relative'>
            <Search className='pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground' />
            <Input
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              placeholder={
                concern === 'PARTS'
                  ? t('catalog.fitmentModal.searchPartsPlaceholder')
                  : t('catalog.fitmentModal.searchLaborPlaceholder')
              }
              className='pl-8'
              data-testid={`fitment-search-input-${concern.toLowerCase()}`}
            />
          </div>
        </div>

        <ScrollArea className='flex-1'>
          <div className='space-y-2 p-4'>
            {isSearching && (
              <div role='status' aria-busy='true' className='space-y-2'>
                <span className='sr-only'>{t('catalog.fitmentModal.searching')}</span>
                {Array.from({ length: 3 }, (_, index) => (
                  <Skeleton key={index} className='h-14 w-full rounded-lg' />
                ))}
              </div>
            )}

            {!isSearching && result && result.items.length === 0 && (
              <Empty className='p-6 md:p-6'>
                <EmptyDescription>{t('catalog.fitmentModal.noResults')}</EmptyDescription>
                {onClearSearch && (
                  <EmptyContent>
                    <Button type='button' variant='outline' size='sm' className='max-md:min-h-11' onClick={onClearSearch}>
                      {t('catalog.fitmentModal.clearSearch')}
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}

            {!isSearching &&
              result?.items.map((item) =>
                isPartsItem(item) ? (
                  <div
                    key={`${item.sourceSystem}-${item.externalId}`}
                    className='rounded-lg border px-3 py-2'
                    data-testid='fitment-search-parts-result'
                  >
                    <div className='flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <div className='text-sm font-medium'>{item.name}</div>
                        <div className='text-xs text-muted-foreground'>
                          {item.articleNumber} · {item.brandLabel}
                        </div>
                        {item.oemNumbers && item.oemNumbers.length > 0 && (
                          <div className='mt-1 text-xs text-muted-foreground'>
                            {t('catalog.fitmentModal.oemPrefix')} {item.oemNumbers.join(', ')}
                          </div>
                        )}
                      </div>
                      <div className='shrink-0 text-right text-sm'>
                        {formatCurrency(item.unitPrice)}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    key={`${item.sourceSystem}-${item.externalId}`}
                    className='rounded-lg border px-3 py-2'
                    data-testid='fitment-search-labor-result'
                  >
                    <div className='flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <div className='text-sm font-medium'>{item.name}</div>
                        <div className='text-xs text-muted-foreground'>
                          {item.externalOperationCode}
                        </div>
                      </div>
                      <Badge variant='outline'>
                        {item.standardAw != null
                          ? t('catalog.fitmentModal.awBadge', { aw: item.standardAw })
                          : t('catalog.fitmentModal.laborBadge')}
                      </Badge>
                    </div>
                  </div>
                ),
              )}
          </div>
        </ScrollArea>
      </div>
    </div>
  )
}
