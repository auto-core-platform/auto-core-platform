import * as React from 'react'
import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import {
  type PlatformTenant,
  type PlatformTenantInvite,
  type UpdatePlatformTenantPayload,
  useCreatePlatformTenant,
  useInvitePlatformTenantAdmin,
  useUpdatePlatformTenant,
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
import { announceInvite } from '@/components/platform/platform-invite-text'
import { PageLoader } from '@/components/ui/PageLoader'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { TenantStatusAction } from '@/components/platform/TenantStatusAction'
import { formatDateTime } from '@/lib/format'
import { TenantFeaturesSection, type TenantFeatureKey } from '@/components/platform/TenantFeaturesSection'
import {
  OnboardingChecklist,
  OnboardingOpenFilter,
  OnboardingProgressCell,
} from './PlatformTenantOnboarding'
import { formatDateUtcMedium } from '@/lib/format/display'
import { PlatformTenantHistorySection } from './PlatformTenantHistorySection'
import { PlatformTenantPeopleSections } from './PlatformTenantPeopleSections'
import { TenantSlugField } from './TenantSlugField'
import { TenantCharsLeft } from './TenantCharsLeft'
import { TENANT_NAME_MAX_LENGTH } from './tenant-slug'
import { parseSlugTaken, type SlugTaken } from './tenant-slug-taken'
import { PlatformTenantCreateDialog } from './PlatformTenantCreateDialog'
import { OwnerMissingBadge } from './OwnerMissingBadge'
import { TenantStatusFilter } from './TenantStatusFilter'
import { useTenantList } from './useTenantList'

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
  const {
    setPagination,
    handleGlobalFilterChange,
    tableState,
    status,
    setStatus,
    statusCounts,
    onlyOpenSetup,
    toggleOnlyOpenSetup,
    loadedTenants,
    tenants,
    pageCount,
    checkedLimit,
    error,
    isLoading,
    refetch,
  } = useTenantList()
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
  const [inviteResult, setInviteResult] = React.useState<PlatformTenantInvite | null>(null)

  const detailTenant = resolveDetailTenant(loadedTenants, selectedTenant)

  const columns = React.useMemo<ColumnDef<PlatformTenant>[]>(
    () => [
      {
        accessorKey: 'name',
        meta: {
          mobile: 'title',
          csv: {
            parts: [
              { id: 'name', header: t('tenants.columns.name') },
              { id: 'slug', header: t('tenants.columns.slug') },
            ],
          },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.name')} />,
        cell: ({ row }) => (
          <div>
            <div className='max-w-[70vw] truncate font-medium sm:max-w-md lg:max-w-xs' title={row.original.name} data-csv-part='name'>{row.original.name}</div>
            <div className='max-w-[70vw] truncate text-xs text-muted-foreground sm:max-w-md lg:max-w-xs' title={row.original.slug} data-csv-part='slug'>{row.original.slug}</div>
            <OwnerMissingBadge tenant={row.original} />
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

  const inviteOwner = async (tenantId: string, email: string) => {
    try {
      const invite = await inviteMutation.mutateAsync({ id: tenantId, data: { email, role: 'OWNER' } })
      toast.success(t('tenants.toast.created'))
      announceInvite(invite, t)
      setInviteResult(invite)
    } catch {
      // One toast names both facts: tenant exists, invitation failed (AUT-2384).
      toast.error(t('tenants.toast.createdInviteFailed', { email }))
    }
  }

  const createTenant = async () => {
    try {
      const created = await createMutation.mutateAsync({
        name: createFormState.name.trim(),
        slug: createFormState.slug.trim().toLowerCase(),
      })
      const adminEmail = createFormState.adminEmail.trim()
      setCreateFormState(defaultTenantFormState)
      setCreateSlugTaken(null)
      setCreateOpen(false)
      setSelectedTenant(created)
      setEditFormState(toEditFormState(created))
      setSheetOpen(true)
      if (adminEmail) {
        await inviteOwner(created.id, adminEmail)
      } else {
        toast.success(t('tenants.toast.created'))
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
          <>
            <TenantStatusFilter value={status} counts={statusCounts} onChange={setStatus} />
            <OnboardingOpenFilter
              active={onlyOpenSetup}
              onToggle={toggleOnlyOpenSetup}
              checkedLimit={checkedLimit}
            />
          </>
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
          if (open) return
          setEditSlugTaken(null)
          setInviteResult(null)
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
                  maxLength={TENANT_NAME_MAX_LENGTH}
                  aria-describedby='tenant-edit-name-count'
                  required
                />
                <TenantCharsLeft id='tenant-edit-name-count' length={editFormState.name.length} max={TENANT_NAME_MAX_LENGTH} />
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

              <OwnerMissingBadge tenant={detailTenant} />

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
              <PlatformTenantPeopleSections
                tenant={detailTenant}
                inviteResult={inviteResult}
                onInviteResult={setInviteResult}
              />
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
