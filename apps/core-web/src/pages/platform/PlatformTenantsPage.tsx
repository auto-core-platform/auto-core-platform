import * as React from 'react'
import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import {
  type PlatformTenant,
  type UpdatePlatformTenantPayload,
  useCreatePlatformTenant,
  useInvitePlatformTenantAdmin,
  usePlatformTenants,
  useUpdatePlatformTenant,
  type ListPlatformTenantsOptions,
} from '@/api/platform-tenants'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { PageLoader } from '@/components/ui/PageLoader'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { TenantStatusAction } from '@/components/platform/TenantStatusAction'
import { formatDateTime } from '@/lib/format'
import { TenantFeaturesSection, type TenantFeatureKey } from '@/components/platform/TenantFeaturesSection'
import {
  isOnboardingOpen,
  OnboardingChecklist,
  OnboardingOpenFilter,
  OnboardingProgressCell,
} from './PlatformTenantOnboarding'
import { formatDateUtcMedium } from '@/lib/format/display'
import { PlatformTenantHistorySection } from './PlatformTenantHistorySection'
import { PlatformTenantPeopleSections } from './PlatformTenantPeopleSections'
import { TenantSlugField } from './TenantSlugField'
import { parseSlugTaken, type SlugTaken } from './tenant-slug-taken'
import { PlatformTenantCreateDialog } from './PlatformTenantCreateDialog'

type TenantFormState = {
  name: string
  slug: string
  adminEmail: string
}

const defaultTenantFormState: TenantFormState = {
  name: '',
  slug: '',
  adminEmail: '',
}

function toEditFormState(tenant: PlatformTenant): TenantFormState {
  return {
    name: tenant.name,
    slug: tenant.slug,
    adminEmail: '',
  }
}

function TenantStatusRow({
  tenant,
  isPending,
  activeTenantId,
  onConfirm,
}: {
  tenant: PlatformTenant
  isPending: boolean
  activeTenantId: string | undefined
  onConfirm: (nextIsActive: boolean) => Promise<boolean>
}) {
  const { t } = useTranslation('platform')
  const isOwnTenant = tenant.id === activeTenantId
  return (
    <div className='mt-6 flex items-center justify-between gap-3 border-t border-border pt-4'>
      <div className='flex items-center gap-2'>
        <span className='text-sm text-muted-foreground'>
          {t('tenants.form.status')}: {tenant.isActive ? t('tenants.form.statusActive') : t('tenants.form.statusInactive')}
        </span>
        {isOwnTenant && tenant.isActive ? (
          <InfoHint label={t('tenants.form.ownTenantHintLabel')}>{t('tenants.form.ownTenantHint')}</InfoHint>
        ) : null}
      </div>
      <TenantStatusAction tenant={tenant} isPending={isPending} isOwnTenant={isOwnTenant} onConfirm={onConfirm} />
    </div>
  )
}

const TENANT_SORT_FIELDS = ['name', 'slug', 'memberCount', 'isActive', 'createdAt'] as const

/** Old or hand-edited URLs may carry a sort field the API rejects with 400; those fall back to the default order. */
function isTenantSortField(field: string | undefined): field is (typeof TENANT_SORT_FIELDS)[number] {
  return TENANT_SORT_FIELDS.some((candidate) => candidate === field)
}

/** The setup filter is not known to the API: it loads the first 100 matches once and pages them here. */
const OPEN_SETUP_FETCH_LIMIT = 100

function toTenantListOptions(
  params: {
    search?: string
    page: number
    pageSize: number
    sortField?: string
    sortDirection?: 'asc' | 'desc'
  },
  onlyOpenSetup: boolean,
): ListPlatformTenantsOptions {
  const userSort = isTenantSortField(params.sortField)
    ? { sortField: params.sortField, sortDirection: params.sortDirection }
    : {}
  // The newest tenants are the ones most likely still in setup, so the capped fetch starts with them.
  const sort = onlyOpenSetup && !userSort.sortField ? { sortField: 'createdAt' as const, sortDirection: 'desc' as const } : userSort
  const paging = onlyOpenSetup
    ? { page: 1, limit: OPEN_SETUP_FETCH_LIMIT }
    : { page: params.page, limit: params.pageSize }
  return { includeInactive: true, search: params.search, ...paging, ...sort }
}

/** Tenants with open setup, paged on the client (see OPEN_SETUP_FETCH_LIMIT). */
export function pageOpenSetupTenants(tenants: PlatformTenant[], page: number, pageSize: number) {
  const open = tenants.filter(isOnboardingOpen)
  const pageCount = Math.max(1, Math.ceil(open.length / pageSize))
  const start = (Math.min(page, pageCount) - 1) * pageSize
  return { rows: open.slice(start, start + pageSize), pageCount }
}

function resolveDetailTenant(tenants: PlatformTenant[], selected: PlatformTenant | null) {
  return tenants.find((tenant) => tenant.id === selected?.id) ?? selected
}

function TenantsLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('platform')
  if (!error) return null

  return (
    <div className='rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
      <div className='flex items-center justify-between gap-4'>
        <span>{getErrorMessage(error, t('tenants.loadFailed'))}</span>
        <Button variant='outline' size='sm' onClick={onRetry}>
          {t('tenants.retry')}
        </Button>
      </div>
    </div>
  )
}

type PlatformTenantsPageProps = {
  /** Set by the platform-only shell when no tenant session exists (AUT-1504). */
  platformSession?: { platformRole: string }
}

/** Tenant session, or the platform session of the platform-only shell (which has no tenant session to ask for). */
function usePageSession(platformSession: PlatformTenantsPageProps['platformSession']) {
  // Asking for a tenant session in the platform-only shell would reset its failed query and unmount the shell.
  const sessionQuery = useAuthSession(undefined, !platformSession)
  return {
    sessionLoading: !platformSession && sessionQuery.isLoading,
    platformRole: platformSession?.platformRole ?? sessionQuery.data?.platformRole,
    activeTenantId: sessionQuery.data?.activeTenant?.id,
  }
}

export default function PlatformTenantsPage({ platformSession }: PlatformTenantsPageProps = {}) {
  const { t } = useTranslation('platform')
  useEffect(() => {
    void ensureNamespaceLoaded('platform')
  }, [])

  const { sessionLoading, platformRole, activeTenantId } = usePageSession(platformSession)
  const { queryParams, setPagination, setGlobalFilter, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  // The server pages the search result: a new term starts at page one, not on a page that no longer exists.
  const handleGlobalFilterChange = React.useCallback<typeof setGlobalFilter>(
    (updater) => {
      setGlobalFilter(updater)
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [setGlobalFilter, setPagination],
  )
  const [onlyOpenSetup, setOnlyOpenSetup] = React.useState(false)
  // The filter changes the page count: start at page one, not on a page that may no longer exist.
  const toggleOnlyOpenSetup = React.useCallback(() => {
    setOnlyOpenSetup((previous) => !previous)
    setPagination((previous) => ({ ...previous, pageIndex: 0 }))
  }, [setPagination])
  const { data: responseData, error, isLoading, refetch } = usePlatformTenants(
    toTenantListOptions(queryParams, onlyOpenSetup),
  )
  const createMutation = useCreatePlatformTenant()
  const updateMutation = useUpdatePlatformTenant()
  const inviteMutation = useInvitePlatformTenantAdmin()

  const [createOpen, setCreateOpen] = React.useState(false)
  const [createFormState, setCreateFormState] = React.useState<TenantFormState>(defaultTenantFormState)
  const [selectedTenant, setSelectedTenant] = React.useState<PlatformTenant | null>(null)
  const [editFormState, setEditFormState] = React.useState<TenantFormState>(defaultTenantFormState)
  const [createSlugTaken, setCreateSlugTaken] = React.useState<SlugTaken | null>(null)
  const [editSlugTaken, setEditSlugTaken] = React.useState<SlugTaken | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)

  const loadedTenants = React.useMemo(() => responseData?.data ?? [], [responseData?.data])
  const detailTenant = resolveDetailTenant(loadedTenants, selectedTenant)
  const { tenants, pageCount } = React.useMemo(() => {
    if (!onlyOpenSetup) {
      return { tenants: loadedTenants, pageCount: Math.max(1, responseData?.meta.totalPages ?? 1) }
    }
    const { rows, pageCount: openPageCount } = pageOpenSetupTenants(loadedTenants, queryParams.page, queryParams.pageSize)
    return { tenants: rows, pageCount: openPageCount }
  }, [loadedTenants, onlyOpenSetup, queryParams.page, queryParams.pageSize, responseData?.meta.totalPages])

  const columns = React.useMemo<ColumnDef<PlatformTenant>[]>(
    () => [
      {
        accessorKey: 'name',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.name')} />,
        cell: ({ row }) => (
          <div>
            <div className='font-medium'>{row.original.name}</div>
            <div className='text-xs text-muted-foreground'>{row.original.slug}</div>
          </div>
        ),
      },
      {
        accessorKey: 'memberCount',
        meta: { mobile: 'trailing' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.members')} />,
      },
      {
        id: 'onboarding',
        enableSorting: false,
        meta: { mobile: 'status' },
        accessorFn: (tenant) => tenant.onboarding.doneCount,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.onboarding')} />,
        cell: ({ row }) => <OnboardingProgressCell onboarding={row.original.onboarding} />,
      },
      {
        accessorKey: 'createdAt',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.createdAt')} />,
        cell: ({ row }) => formatDateUtcMedium(row.original.createdAt),
      },
      {
        accessorKey: 'isActive',
        meta: { mobile: 'additional' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.status')} />,
        cell: ({ row }) => (
          <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'INACTIVE'} />
        ),
      },
      {
        accessorKey: 'updatedAt',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.updatedAt')} />,
        cell: ({ row }) => formatDateTime(row.original.updatedAt),
        // The list API sorts by name, slug, members and status only.
        enableSorting: false,
        meta: { mobile: 'details' },
      },
    ],
    [t],
  )

  if (sessionLoading) {
    return <PageLoader />
  }

  if (platformRole !== 'SUPER_ADMIN') {
    return <Navigate to='/dashboard' replace />
  }

  const inviteFirstAdmin = async (tenantId: string, email: string) => {
    try {
      await inviteMutation.mutateAsync({ id: tenantId, data: { email, role: 'ADMIN' } })
      toast.success(t('tenants.toast.invited'))
    } catch (inviteError: unknown) {
      toast.error(getErrorMessage(inviteError, t('tenants.toast.createdInviteFailed')))
    }
  }

  const createTenant = async () => {
    try {
      const created = await createMutation.mutateAsync({
        name: createFormState.name.trim(),
        slug: createFormState.slug.trim().toLowerCase(),
      })
      toast.success(t('tenants.toast.created'))
      const adminEmail = createFormState.adminEmail.trim()
      setCreateFormState(defaultTenantFormState)
      setCreateSlugTaken(null)
      setCreateOpen(false)
      setSelectedTenant(created)
      setEditFormState(toEditFormState(created))
      setSheetOpen(true)
      if (adminEmail) {
        await inviteFirstAdmin(created.id, adminEmail)
      }
    } catch (createError: unknown) {
      const taken = parseSlugTaken(createError, t('tenants.toast.createFailed'))
      if (taken) {
        setCreateSlugTaken(taken)
        return
      }
      toast.error(getErrorMessage(createError, t('tenants.toast.createFailed')))
    }
  }

  const openSimilarTenant = (tenant: PlatformTenant) => {
    setCreateOpen(false)
    setSelectedTenant(tenant)
    setEditSlugTaken(null)
    setEditFormState(toEditFormState(tenant))
    setSheetOpen(true)
  }

  const saveTenant = async (
    data: UpdatePlatformTenantPayload,
    successMessage: string,
  ) => {
    if (!selectedTenant) return false

    try {
      const updatedTenant = await updateMutation.mutateAsync({ id: selectedTenant.id, data })

      toast.success(successMessage)
      setSelectedTenant(updatedTenant)
      setEditFormState(toEditFormState(updatedTenant))
      setEditSlugTaken(null)
      return true
    } catch (updateError: unknown) {
      const taken = parseSlugTaken(updateError, t('tenants.toast.updateFailed'))
      if (taken) {
        setEditSlugTaken(taken)
        return false
      }
      toast.error(getErrorMessage(updateError, t('tenants.toast.updateFailed')))
      return false
    }
  }

  const handleSaveTenant = async (event: React.FormEvent) => {
    event.preventDefault()
    await saveTenant(
      { name: editFormState.name.trim(), slug: editFormState.slug.trim().toLowerCase() },
      t('tenants.toast.updated'),
    )
  }

  const handleStatusChange = (nextIsActive: boolean) =>
    saveTenant(
      { isActive: nextIsActive },
      nextIsActive ? t('tenants.toast.activated') : t('tenants.toast.deactivated'),
    )

  const handleFeatureChange = (feature: TenantFeatureKey, enabled: boolean) =>
    saveTenant({ [feature]: enabled }, t('tenants.toast.featuresUpdated'))

  return (
    <div className='space-y-6'>
      <PageHeader
        title={t('tenants.pageTitle')}
        description={t('tenants.pageDescription')}
        actions={
          <Button className='max-sm:min-h-11' onClick={() => setCreateOpen(true)}>
            {t('tenants.createButton')}
          </Button>
        }
      />

      <TenantsLoadError error={error} onRetry={() => void refetch()} />

      <DataTable
        columns={columns}
        data={tenants}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('tenants.searchPlaceholder')}
        toolbarFilters={
          <OnboardingOpenFilter
            active={onlyOpenSetup}
            onToggle={toggleOnlyOpenSetup}
            checkedLimit={(responseData?.meta.total ?? 0) > OPEN_SETUP_FETCH_LIMIT ? OPEN_SETUP_FETCH_LIMIT : undefined}
          />
        }
        setPagination={setPagination}
        setGlobalFilter={handleGlobalFilterChange}
        rowBehaviour={{
          onRowClick: (tenant) => {
            setSelectedTenant(tenant)
            setEditSlugTaken(null)
            setEditFormState(toEditFormState(tenant))
            setSheetOpen(true)
          },
        }}
        {...tableState}
      />

      <PlatformTenantCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        form={createFormState}
        slugTaken={createSlugTaken}
        onSlugEdited={() => setCreateSlugTaken(null)}
        onFormChange={(patch) => setCreateFormState((previous) => ({ ...previous, ...patch }))}
        isPending={createMutation.isPending}
        onCreate={createTenant}
        onOpenSimilar={openSimilarTenant}
      />

      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open)
          if (!open) setEditSlugTaken(null)
        }}
      >
        <SheetContent side='right' className='w-full overflow-y-auto sm:max-w-xl'>
          <SheetHeader className='mb-6'>
            <SheetTitle>{t('tenants.editSheet.title')}</SheetTitle>
            <SheetDescription>
              {t('tenants.editSheet.description')}
            </SheetDescription>
          </SheetHeader>

          {detailTenant ? (
            <form onSubmit={handleSaveTenant} className='space-y-4'>
              <div className='space-y-2'>
                <Label htmlFor='tenant-edit-name'>{t('tenants.form.name')}</Label>
                <Input
                  id='tenant-edit-name'
                  value={editFormState.name}
                  onChange={(event) => setEditFormState((previous) => ({
                    ...previous,
                    name: event.target.value,
                  }))}
                  required
                />
              </div>

              <TenantSlugField
                id='tenant-edit-slug'
                value={editFormState.slug}
                taken={editSlugTaken}
                onChange={(slug) => {
                  setEditSlugTaken(null)
                  setEditFormState((previous) => ({ ...previous, slug }))
                }}
              />

              <div className='rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground'>
                {t('tenants.editSheet.currentMembers', { count: detailTenant.memberCount })}
              </div>

              <OnboardingChecklist onboarding={detailTenant.onboarding} />

              <SheetFooter>
                <Button type='submit' disabled={updateMutation.isPending}>
                  {t('tenants.editSheet.submit')}
                </Button>
              </SheetFooter>
            </form>
          ) : null}

          {selectedTenant ? (
            <TenantStatusRow
              tenant={detailTenant ?? selectedTenant}
              isPending={updateMutation.isPending}
              activeTenantId={activeTenantId}
              onConfirm={handleStatusChange}
            />
          ) : null}
          {detailTenant ? (
            <>
              <PlatformTenantPeopleSections tenant={detailTenant} />
              <TenantFeaturesSection
                tenant={detailTenant}
                isPending={updateMutation.isPending}
                onConfirm={handleFeatureChange}
              />
              <PlatformTenantHistorySection tenantId={detailTenant.id} />
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
