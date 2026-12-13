import * as React from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type PublicApiScope,
  type TenantApiKey,
  type TenantApiKeyCreated,
  useCreateTenantApiKey,
  useRevokeTenantApiKey,
  useTenantApiKeys,
  grantableApiKeyScopeOptions,
  platformLockedApiKeyScopeOptions,
} from '@/api/api-keys'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { ApiKeyRequestsDialog } from '@/components/settings/ApiKeyRequestsDialog'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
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
import { Checkbox } from '@/components/ui/checkbox'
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
import { ApiKeyExpiryBanner } from './ApiKeyExpiryBanner'
import { ApiKeyExpiryPicker } from './ApiKeyExpiryPicker'
import { RenewApiKeyDialog } from './RenewApiKeyDialog'
import { ApiKeyStatusFilterBar } from './ApiKeyStatusFilterBar'
import {
  DEFAULT_API_KEY_STATUS_FILTER,
  SCOPE_I18N_KEYS,
  apiKeyRevocationNote,
  filterApiKeysByStatus,
  type ApiKeyStatusFilter,
} from './api-key-view'
import { DEFAULT_EXPIRY_CHOICE, expiryWarning, resolveExpiresAt, type ExpiryChoice } from './api-key-expiry'
import { OneTimeSecretDialog, OneTimeSecretField } from './OneTimeSecretDialog'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

function formatDateTimeOrFallback(value: string | null | undefined, fallback: string) {
  return value ? formatDateTime(value) : fallback
}

function sortApiKeys(keys: TenantApiKey[], field?: string, direction?: 'asc' | 'desc') {
  if (!field) return keys

  const valueOf = (key: TenantApiKey): string => {
    switch (field) {
      case 'name':
        return key.name.toLowerCase()
      case 'keyPrefix':
        return key.keyPrefix
      case 'status':
        return key.status
      case 'lastUsedAt':
        return key.lastUsedAt ?? ''
      case 'expiresAt':
        return key.expiresAt ?? ''
      default:
        return ''
    }
  }

  const factor = direction === 'asc' ? 1 : -1
  return [...keys].sort((left, right) => valueOf(left).localeCompare(valueOf(right)) * factor)
}

/**
 * Settings tab for tenant API keys (ADR-0026). Only OWNER and ADMIN see it (the page gates the tab). The
 * full key is shown exactly once, in the dialog that follows creation, and is never kept after it closes.
 */
export function ApiKeysSettingsTab() {
  const { t } = useTranslation(['settings', 'common'])
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, error, isLoading, refetch } = useTenantApiKeys()
  const { data: session } = useAuthSession()
  const access = useAccess()
  const publicApiWriteEnabled = session?.publicApiWriteEnabled === true
  const createMutation = useCreateTenantApiKey()
  const revokeMutation = useRevokeTenantApiKey()

  const [createOpen, setCreateOpen] = React.useState(false)
  const [createName, setCreateName] = React.useState('')
  const [createScopes, setCreateScopes] = React.useState<PublicApiScope[]>([])
  const [createExpiryChoice, setCreateExpiryChoice] = React.useState<ExpiryChoice>(DEFAULT_EXPIRY_CHOICE)
  const [createExpiresOn, setCreateExpiresOn] = React.useState('')
  const [createError, setCreateError] = React.useState<string | null>(null)
  const [createdKey, setCreatedKey] = React.useState<TenantApiKeyCreated | null>(null)
  const [revokeTarget, setRevokeTarget] = React.useState<TenantApiKey | null>(null)
  const [renewTarget, setRenewTarget] = React.useState<TenantApiKey | null>(null)
  const [requestsTarget, setRequestsTarget] = React.useState<TenantApiKey | null>(null)
  const [statusFilter, setStatusFilter] = React.useState<ApiKeyStatusFilter>(DEFAULT_API_KEY_STATUS_FILTER)

  const keys = React.useMemo(() => responseData?.data ?? [], [responseData?.data])

  const filteredKeys = React.useMemo(() => {
    const term = (queryParams.search ?? '').trim().toLowerCase()
    const byStatus = filterApiKeysByStatus(keys, statusFilter)
    if (!term) return byStatus

    return byStatus.filter((key) =>
      [key.name, key.keyPrefix, key.status, key.createdByEmail ?? '', ...key.scopes,
        ...key.scopes.map((scope) => t(`apiKeys.scopes.${SCOPE_I18N_KEYS[scope as PublicApiScope]}.label`))]
        .some((value) => value.toLowerCase().includes(term)),
    )
  }, [keys, queryParams.search, statusFilter, t])

  const sortedKeys = React.useMemo(
    () => sortApiKeys(filteredKeys, queryParams.sortField, queryParams.sortDirection),
    [filteredKeys, queryParams.sortDirection, queryParams.sortField],
  )

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedKeys.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return

    setPagination((previous) => ({
      ...previous,
      pageIndex: pageCount - 1,
    }))
  }, [pageCount, queryParams.page, setPagination])

  const pageStart = (currentPage - 1) * pageSize
  const pagedKeys = sortedKeys.slice(pageStart, pageStart + pageSize)

  const columns = React.useMemo<ColumnDef<TenantApiKey>[]>(
    () => [
      {
        id: 'name',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('apiKeys.columns.name')} />,
        cell: ({ row }) => (
          <div>
            <div className='font-medium'>{row.original.name}</div>
            <div className='text-xs text-muted-foreground'>{row.original.createdByEmail ?? t('apiKeys.unknownCreator')}</div>
          </div>
        ),
        meta: { mobile: 'title' },
      },
      {
        id: 'keyPrefix',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('apiKeys.columns.keyPrefix')} />,
        cell: ({ row }) => <code className='font-mono text-xs'>{`${row.original.keyPrefix}…`}</code>,
        meta: { mobile: 'subtitle' },
      },
      {
        id: 'scopes',
        header: t('apiKeys.columns.scopes'),
        cell: ({ row }) => (
          <div className='flex flex-wrap gap-1'>
            {row.original.scopes.map((scope) => (
              <Badge key={scope} variant='outline'>
                {t(`apiKeys.scopes.${SCOPE_I18N_KEYS[scope as PublicApiScope]}.label`)}
              </Badge>
            ))}
          </div>
        ),
        meta: { mobile: 'additional' },
      },
      {
        id: 'status',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('apiKeys.columns.status')} />,
        cell: ({ row }) => (
          <div className='flex flex-wrap gap-1'>
            <StatusBadge status={row.original.status} />
            {row.original.replacedByKeyId ? <Badge variant='outline'>{t('apiKeys.replaced')}</Badge> : null}
          </div>
        ),
        meta: { mobile: 'status' },
      },
      {
        id: 'revocation',
        header: t('apiKeys.columns.revocation'),
        accessorFn: (key) => apiKeyRevocationNote(key, t),
        cell: ({ getValue }) => {
          const note = getValue<string>()
          return note ? <span data-testid='api-key-revoked-note'>{note}</span> : null
        },
        meta: { mobile: 'additional' },
      },
      {
        id: 'lastUsedAt',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('apiKeys.columns.lastUsed')} />,
        cell: ({ row }) => formatDateTimeOrFallback(row.original.lastUsedAt, t('apiKeys.never')),
        meta: { mobile: 'hidden' },
      },
      {
        id: 'expiresAt',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('apiKeys.columns.expires')} />,
        cell: ({ row }) => {
          const warning = expiryWarning(row.original)
          return (
            <div className='space-y-1'>
              <div>{formatDateTimeOrFallback(row.original.expiresAt, t('apiKeys.never'))}</div>
              {warning ? (
                <Badge variant={warning.level === 'urgent' ? 'destructive' : 'outline'}>
                  {t('apiKeys.expiresInDays', { count: warning.days })}
                </Badge>
              ) : null}
            </div>
          )
        },
        meta: { mobile: 'additional' },
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className='flex flex-wrap gap-2'>
            {row.original.status === 'ACTIVE' && !row.original.replacedByKeyId ? (
              <Button variant='outline' size='sm' className='min-h-11' onClick={() => setRenewTarget(row.original)}>
                {t('apiKeys.renew')}
              </Button>
            ) : null}
            <Button variant='outline' size='sm' className='min-h-11' onClick={() => setRequestsTarget(row.original)}>
              {t('apiKeys.requestsButton')}
            </Button>
            {row.original.status === 'ACTIVE' ? (
              <Button variant='outline' size='sm' className='min-h-11' onClick={() => setRevokeTarget(row.original)}>
                {t('apiKeys.revoke')}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [t],
  )

  const resetCreateForm = () => {
    setCreateName('')
    setCreateScopes([])
    setCreateExpiryChoice(DEFAULT_EXPIRY_CHOICE)
    setCreateExpiresOn('')
    setCreateError(null)
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()

    const name = createName.trim()
    if (!name) {
      setCreateError(t('apiKeys.createDialog.nameRequired'))
      return
    }
    if (createScopes.length === 0) {
      setCreateError(t('apiKeys.createDialog.scopesRequired'))
      return
    }

    const expiresAt = resolveExpiresAt(createExpiryChoice, createExpiresOn)
    if (createExpiryChoice === 'custom' && !expiresAt) {
      setCreateError(t('apiKeys.expiry.dateRequired'))
      return
    }

    setCreateError(null)
    try {
      const created = await createMutation.mutateAsync({
        name,
        scopes: createScopes,
        ...(expiresAt ? { expiresAt } : {}),
      })
      setCreateOpen(false)
      setCreatedKey(created)
    } catch (mutationError) {
      setCreateError(getErrorMessage(mutationError, t('apiKeys.toast.createdFailed')))
    }
  }

  const copyToken = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token)
      toast.success(t('apiKeys.toast.copied'))
      return true
    } catch {
      toast.error(t('apiKeys.toast.copyFailed'))
      return false
    }
  }

  const handleRevoke = async () => {
    if (!revokeTarget) return

    try {
      await revokeMutation.mutateAsync(revokeTarget.id)
      toast.success(t('apiKeys.toast.revoked'))
      setRevokeTarget(null)
    } catch (mutationError) {
      toast.error(getErrorMessage(mutationError, t('apiKeys.toast.revokeFailed')))
    }
  }

  return (
    <div className='space-y-6'>
      <div className='flex justify-end'>
        <Button
          onClick={() => {
            resetCreateForm()
            setCreateOpen(true)
          }}
        >
          {t('apiKeys.createButton')}
        </Button>
      </div>

      <ApiKeyExpiryBanner keys={keys} />

      {error ? (
        <div className='rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
          <div className='flex items-center justify-between gap-4'>
            <span>{getErrorMessage(error, t('apiKeys.loadFailed'))}</span>
            <Button variant='outline' size='sm' onClick={() => void refetch()}>
              {t('apiKeys.retry')}
            </Button>
          </div>
        </div>
      ) : null}

      <ApiKeyStatusFilterBar value={statusFilter} onChange={setStatusFilter} />

      <DataTable
        columns={columns}
        data={pagedKeys}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('apiKeys.searchPlaceholder')}
        emptyStateMessage={keys.length === 0 ? t('apiKeys.emptyState') : t('apiKeys.filter.empty')}
        setPagination={setPagination}
        {...tableState}
      />

      <ApiKeyRequestsDialog apiKey={requestsTarget} onClose={() => setRequestsTarget(null)} />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('apiKeys.createDialog.title')}</DialogTitle>
            <DialogDescription>{t('apiKeys.createDialog.description')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='api-key-name'>{t('apiKeys.createDialog.name')}</Label>
              <Input
                id='api-key-name'
                value={createName}
                maxLength={120}
                placeholder={t('apiKeys.createDialog.namePlaceholder')}
                onChange={(event) => setCreateName(event.target.value)}
              />
            </div>

            <fieldset className='space-y-3'>
              <legend className='text-sm font-medium'>{t('apiKeys.createDialog.scopesLegend')}</legend>
              {grantableApiKeyScopeOptions(publicApiWriteEnabled, access).map((option) => {
                const checkboxId = `api-key-scope-${option.value}`
                return (
                  <div key={option.value} className='flex items-start gap-3'>
                    <Checkbox
                      id={checkboxId}
                      checked={createScopes.includes(option.value)}
                      onCheckedChange={(checked) =>
                        setCreateScopes((previous) =>
                          checked === true
                            ? [...previous, option.value]
                            : previous.filter((scope) => scope !== option.value),
                        )
                      }
                    />
                    <div>
                      <Label htmlFor={checkboxId}>{t(`apiKeys.scopes.${SCOPE_I18N_KEYS[option.value]}.label`)}</Label>
                      <p className='text-xs text-muted-foreground'>
                        {t(`apiKeys.scopes.${SCOPE_I18N_KEYS[option.value]}.description`)} <code>{option.value}</code>
                      </p>
                    </div>
                  </div>
                )
              })}
              {platformLockedApiKeyScopeOptions(publicApiWriteEnabled).map((option) => {
                const checkboxId = `api-key-scope-${option.value}`
                const reasonId = `${checkboxId}-reason`
                return (
                  <div key={option.value} className='flex items-start gap-3 opacity-60'>
                    <Checkbox id={checkboxId} checked={false} disabled aria-describedby={reasonId} />
                    <div>
                      <Label htmlFor={checkboxId}>{t(`apiKeys.scopes.${SCOPE_I18N_KEYS[option.value]}.label`)}</Label>
                      <p id={reasonId} className='text-xs text-muted-foreground'>
                        {t('apiKeys.createDialog.scopeLocked')}
                      </p>
                    </div>
                  </div>
                )
              })}
            </fieldset>

            <ApiKeyExpiryPicker
              idPrefix='api-key-create'
              choice={createExpiryChoice}
              customDate={createExpiresOn}
              onChoiceChange={setCreateExpiryChoice}
              onCustomDateChange={setCreateExpiresOn}
            />

            {createError ? (
              <p role='alert' className='text-sm text-destructive'>
                {createError}
              </p>
            ) : null}

            <DialogFooter>
              <Button type='submit' disabled={createMutation.isPending}>
                {createMutation.isPending ? t('apiKeys.createDialog.creating') : t('apiKeys.createDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <OneTimeSecretDialog open={createdKey !== null} title={t('apiKeys.createdDialog.title')} onClose={() => setCreatedKey(null)}>
        <OneTimeSecretField
          id='api-key-token'
          label={t('apiKeys.createdDialog.label')}
          copyLabel={t('apiKeys.createdDialog.copy')}
          value={createdKey?.token ?? ''}
          onCopy={copyToken}
        />
      </OneTimeSecretDialog>

      <RenewApiKeyDialog
        target={renewTarget}
        onClose={() => setRenewTarget(null)}
        onRenewed={(created) => {
          setRenewTarget(null)
          setCreatedKey(created)
        }}
      />

      <AlertDialog open={revokeTarget !== null} onOpenChange={(open) => { if (!open) setRevokeTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('apiKeys.revokeDialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('apiKeys.revokeDialog.description', { name: revokeTarget?.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={revokeMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                void handleRevoke()
              }}
            >
              {t('apiKeys.revokeDialog.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
