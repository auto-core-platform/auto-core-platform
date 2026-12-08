import * as React from 'react'
import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import {
  type PlatformTenant,
  useCreatePlatformTenant,
  useInvitePlatformTenantAdmin,
  usePlatformTenants,
  useUpdatePlatformTenant,
} from '@/api/platform-tenants'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded, translateEnum } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { TenantStatusAction } from '@/components/platform/TenantStatusAction'
import { PlatformTenantInviteSection } from './PlatformTenantInviteSection'

type TenantFormState = {
  name: string
  slug: string
  adminEmail: string
}

const SLUG_INVALID_CODE = 'PLATFORM_TENANT_SLUG_INVALID'

/** The field message when the API rejected the slug, otherwise null (caller shows a toast). */
function getSlugFieldError(error: unknown): string | null {
  return getErrorCode(error) === SLUG_INVALID_CODE ? getErrorMessage(error) : null
}

type SlugForm = 'create' | 'edit'
type SlugErrors = Record<SlugForm, string | null>
type SlugErrorState = { set: (form: SlugForm, message: string | null) => void }

/** Slug rejections show at the slug field; every other failure is a toast with the given fallback. */
function reportTenantError(error: unknown, state: SlugErrorState, form: SlugForm, fallback: string) {
  const slugError = getSlugFieldError(error)
  state.set(form, slugError)
  if (slugError === null) toast.error(getErrorMessage(error, fallback))
}

function slugSetter(setForm: React.Dispatch<React.SetStateAction<TenantFormState>>) {
  return (slug: string) => setForm((previous) => ({ ...previous, slug }))
}

type SlugFieldProps = {
  id: string
  value: string
  error: string | null
  placeholder?: string
  onValueChange: (slug: string) => void
  onClearError: () => void
}

function SlugField({ id, value, error, placeholder, onValueChange, onClearError }: SlugFieldProps) {
  const { t } = useTranslation('platform')
  const errorId = `${id}-error`
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{t('tenants.form.slug')}</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => {
          onClearError()
          onValueChange(event.target.value)
        }}
        placeholder={placeholder}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        required
      />
      {error && (
        <p id={errorId} role='alert' className='text-xs text-destructive'>
          {error}
        </p>
      )}
    </div>
  )
}

const defaultTenantFormState: TenantFormState = {
  name: '',
  slug: '',
  adminEmail: '',
}

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

function matchesTenantSearch(tenant: PlatformTenant, term: string) {
  if (!term) return true

  const haystack = [
    tenant.name,
    tenant.slug,
    String(tenant.memberCount),
    tenant.isActive ? translateEnum('status', 'ACTIVE') : translateEnum('status', 'INACTIVE'),
  ]

  return haystack.some((entry) => entry.toLowerCase().includes(term))
}

function sortTenants(
  tenants: PlatformTenant[],
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
) {
  if (!sortField) return tenants

  const direction = sortDirection === 'desc' ? -1 : 1

  return [...tenants].sort((left, right) => {
    if (sortField === 'name') {
      return direction * left.name.localeCompare(right.name)
    }

    if (sortField === 'slug') {
      return direction * left.slug.localeCompare(right.slug)
    }

    if (sortField === 'memberCount') {
      return direction * (left.memberCount - right.memberCount)
    }

    if (sortField === 'isActive') {
      return direction * (Number(left.isActive) - Number(right.isActive))
    }

    return 0
  })
}

function toEditFormState(tenant: PlatformTenant): TenantFormState {
  return {
    name: tenant.name,
    slug: tenant.slug,
    adminEmail: '',
  }
}

type TenantTableQuery = {
  search?: string
  sortField?: string
  sortDirection?: 'asc' | 'desc'
  pageSize: number
  page: number
}

function usePagedTenants(
  tenants: PlatformTenant[],
  queryParams: TenantTableQuery,
  setPagination: React.Dispatch<React.SetStateAction<{ pageIndex: number; pageSize: number }>>,
) {
  const filteredTenants = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return tenants.filter((tenant) => matchesTenantSearch(tenant, term))
  }, [tenants, queryParams.search])

  const sortedTenants = React.useMemo(
    () => sortTenants(filteredTenants, queryParams.sortField, queryParams.sortDirection),
    [filteredTenants, queryParams.sortDirection, queryParams.sortField],
  )

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedTenants.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return

    setPagination((previous) => ({
      ...previous,
      pageIndex: pageCount - 1,
    }))
  }, [pageCount, queryParams.page, setPagination])

  const pageStart = (currentPage - 1) * pageSize
  const pagedTenants = sortedTenants.slice(pageStart, pageStart + pageSize)

  return { pagedTenants, pageCount }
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
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, error, isLoading, refetch } = usePlatformTenants({
    includeInactive: true,
    limit: 100,
  })
  const createMutation = useCreatePlatformTenant()
  const updateMutation = useUpdatePlatformTenant()
  const inviteMutation = useInvitePlatformTenantAdmin()

  const [createOpen, setCreateOpen] = React.useState(false)
  const [createFormState, setCreateFormState] = React.useState<TenantFormState>(defaultTenantFormState)
  const [selectedTenant, setSelectedTenant] = React.useState<PlatformTenant | null>(null)
  const [editFormState, setEditFormState] = React.useState<TenantFormState>(defaultTenantFormState)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const [slugErrors, setSlugErrors] = React.useState<SlugErrors>({ create: null, edit: null })
  const slugState: SlugErrorState = {
    set: (form, message) => setSlugErrors((previous) => ({ ...previous, [form]: message })),
  }

  const tenants = React.useMemo(() => responseData?.data ?? [], [responseData?.data])
  const detailTenant = resolveDetailTenant(tenants, selectedTenant)

  const { pagedTenants, pageCount } = usePagedTenants(tenants, queryParams, setPagination)

  const columns = React.useMemo<ColumnDef<PlatformTenant>[]>(
    () => [
      {
        accessorKey: 'name',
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
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.members')} />,
      },
      {
        accessorKey: 'isActive',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('tenants.columns.status')} />,
        cell: ({ row }) => (
          <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'INACTIVE'} />
        ),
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

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    slugState.set('create', null)

    try {
      const created = await createMutation.mutateAsync({
        name: createFormState.name.trim(),
        slug: createFormState.slug.trim().toLowerCase(),
      })
      toast.success(t('tenants.toast.created'))
      const adminEmail = createFormState.adminEmail.trim()
      setCreateFormState(defaultTenantFormState)
      setCreateOpen(false)
      setSelectedTenant(created)
      setEditFormState(toEditFormState(created))
      setSheetOpen(true)
      if (adminEmail) {
        await inviteFirstAdmin(created.id, adminEmail)
      }
    } catch (createError: unknown) {
      reportTenantError(createError, slugState, 'create', t('tenants.toast.createFailed'))
    }
  }

  const saveTenant = async (
    data: { name?: string; slug?: string; isActive?: boolean },
    successMessage: string,
  ) => {
    if (!selectedTenant) return false
    slugState.set('edit', null)

    try {
      const updatedTenant = await updateMutation.mutateAsync({ id: selectedTenant.id, data })

      toast.success(successMessage)
      setSelectedTenant(updatedTenant)
      setEditFormState(toEditFormState(updatedTenant))
      return true
    } catch (updateError: unknown) {
      reportTenantError(updateError, slugState, 'edit', t('tenants.toast.updateFailed'))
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
        data={pagedTenants}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('tenants.searchPlaceholder')}
        setPagination={setPagination}
        rowBehaviour={{
          onRowClick: (tenant) => {
            setSelectedTenant(tenant)
            setEditFormState(toEditFormState(tenant))
            slugState.set('edit', null)
            setSheetOpen(true)
          },
        }}
        {...tableState}
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('tenants.createDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('tenants.createDialog.description')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='tenant-name'>{t('tenants.form.name')}</Label>
              <Input
                id='tenant-name'
                value={createFormState.name}
                onChange={(event) => setCreateFormState((previous) => ({
                  ...previous,
                  name: event.target.value,
                }))}
                required
              />
            </div>

            <SlugField
              id='tenant-slug'
              value={createFormState.slug}
              error={slugErrors.create}
              placeholder={t('tenants.createDialog.slugPlaceholder')}
              onClearError={() => slugState.set('create', null)}
              onValueChange={slugSetter(setCreateFormState)}
            />

            <div className='space-y-2'>
              <Label htmlFor='tenant-admin-email'>{t('tenants.createDialog.adminEmail')}</Label>
              <Input
                id='tenant-admin-email'
                type='email'
                value={createFormState.adminEmail}
                onChange={(event) => setCreateFormState((previous) => ({
                  ...previous,
                  adminEmail: event.target.value,
                }))}
              />
            </div>

            <DialogFooter>
              <Button type='submit' disabled={createMutation.isPending}>
                {t('tenants.createDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side='right' className='w-full sm:max-w-xl'>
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

              <SlugField
                id='tenant-edit-slug'
                value={editFormState.slug}
                error={slugErrors.edit}
                onClearError={() => slugState.set('edit', null)}
                onValueChange={slugSetter(setEditFormState)}
              />

              <div className='rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground'>
                {t('tenants.editSheet.currentMembers', { count: detailTenant.memberCount })}
              </div>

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
          {detailTenant ? <PlatformTenantInviteSection tenant={detailTenant} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
