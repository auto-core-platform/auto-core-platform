import * as React from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { type Bay, useBays, useCreateBay, useDeleteBay, useUpdateBay } from '@/api/bays'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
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
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BayDeactivationDialog } from './BayDeactivationDialog'
import { BayDeleteDialog, type BayDeleteRequest } from './BayDeleteDialog'
import { useBayDeactivation } from './useBayDeactivation'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'

type BayKind = Bay['kind']

type BayFormState = {
  name: string
  kind: BayKind
}

const BAY_KINDS: BayKind[] = ['LIFT', 'ALIGNMENT', 'WASH', 'OTHER']

const defaultFormState: BayFormState = {
  name: '',
  kind: 'OTHER',
}

function BayKindSelect({
  id,
  value,
  onChange,
  label,
}: {
  id?: string
  value: BayKind
  onChange: (kind: BayKind) => void
  label: string
}) {
  const { t } = useTranslation('settings')
  return (
    <Select value={value} onValueChange={(next) => onChange(next as BayKind)}>
      <SelectTrigger id={id} aria-label={label} className='h-9 w-44 max-sm:w-full'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BAY_KINDS.map((kind) => (
          <SelectItem key={kind} value={kind}>
            {t(`bays.kinds.${kind}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

function matchesBaySearch(bay: Bay, term: string, t: TFunction<'settings'>) {
  if (!term) return true

  const haystack = [
    bay.name,
    t(`bays.kinds.${bay.kind}`),
    bay.isActive ? t('bays.search.active') : t('bays.search.inactive'),
    String(bay.sortOrder),
  ]

  return haystack.some((entry) => entry.toLowerCase().includes(term))
}

function sortBays(
  bays: Bay[],
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
) {
  if (!sortField) return bays

  const direction = sortDirection === 'desc' ? -1 : 1

  return [...bays].sort((left, right) => {
    if (sortField === 'name') {
      return direction * left.name.localeCompare(right.name)
    }

    if (sortField === 'kind') {
      return direction * left.kind.localeCompare(right.kind)
    }

    if (sortField === 'isActive') {
      return direction * ((Number(left.isActive)) - (Number(right.isActive)))
    }

    if (sortField === 'sortOrder') {
      return direction * (left.sortOrder - right.sortOrder)
    }

    return 0
  })
}

export function BaySettingsTab() {
  const { t } = useTranslation(['settings', 'common'])
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })

  const { data: responseData, isLoading } = useBays({
    includeInactive: true,
    limit: 100,
  })
  const createMutation = useCreateBay()
  const updateMutation = useUpdateBay()
  const deleteMutation = useDeleteBay()

  const access = useAccess()
  const canUpdate = can(access, 'bay.update')
  const [createOpen, setCreateOpen] = React.useState(false)
  const [deleteRequest, setDeleteRequest] = React.useState<BayDeleteRequest | null>(null)
  const [formState, setFormState] = React.useState<BayFormState>(defaultFormState)
  const [nameError, setNameError] = React.useState<string | null>(null)

  const bays = React.useMemo(() => responseData?.data ?? [], [responseData?.data])

  const filteredBays = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return bays.filter((bay) => matchesBaySearch(bay, term, t))
  }, [bays, queryParams.search, t])

  const sortedBays = React.useMemo(
    () => sortBays(filteredBays, queryParams.sortField, queryParams.sortDirection),
    [filteredBays, queryParams.sortDirection, queryParams.sortField],
  )

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedBays.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return

    setPagination((previous) => ({
      ...previous,
      pageIndex: pageCount - 1,
    }))
  }, [pageCount, queryParams.page, setPagination])

  const pageStart = (currentPage - 1) * pageSize
  const pagedBays = sortedBays.slice(pageStart, pageStart + pageSize)

  const runUpdate = React.useCallback(
    async (
      id: string,
      data: {
        name?: string
        kind?: BayKind
        isActive?: boolean
        sortOrder?: number
      },
      successMessage: string,
      fallbackMessage: string,
    ) => {
      try {
        await updateMutation.mutateAsync({ id, data })
        toast.success(successMessage)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, fallbackMessage))
        throw error
      }
    },
    [updateMutation],
  )

  const deactivation = useBayDeactivation(runUpdate)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()

    const normalizedName = formState.name.trim()
    if (createMutation.isPending) return
    if (!normalizedName) {
      setNameError(t('bays.toast.nameRequired'))
      return
    }

    try {
      await createMutation.mutateAsync({
        name: normalizedName,
        kind: formState.kind,
        isActive: true,
      })

      toast.success(t('bays.toast.created'))
      setFormState(defaultFormState)
      setNameError(null)
      setCreateOpen(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bays.toast.createFailed')))
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await deleteMutation.mutateAsync(id)
      toast.success(t('bays.toast.deleted'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bays.toast.deleteFailed')))
    }
  }

  const columns = React.useMemo<ColumnDef<Bay>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('bays.columns.name')} />,
        cell: ({ row }) => (
          <InlineEdit
            readOnly={!canUpdate}
            value={row.original.name}
            onSave={async (nextName) => {
              const normalizedName = nextName.trim()
              if (!normalizedName) {
                toast.error(t('bays.toast.nameRequired'))
                throw new Error(t('bays.toast.nameRequired'))
              }

              await runUpdate(
                row.original.id,
                { name: normalizedName },
                t('bays.toast.updated'),
                t('bays.toast.updateNameFailed'),
              )
            }}
          />
        ),
      },
      {
        accessorKey: 'kind',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('bays.columns.kind')} />,
        cell: ({ row }) => (
          <BayKindSelect
            value={row.original.kind}
            label={t('bays.columns.kind')}
            onChange={(kind) => {
              void runUpdate(row.original.id, { kind }, t('bays.toast.kindUpdated'), t('bays.toast.updateKindFailed'))
            }}
          />
        ),
      },
      {
        accessorKey: 'isActive',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('bays.columns.active')} />,
        cell: ({ row }) =>
          !row.original.isActive ? <StatusBadge status="INACTIVE" /> : null,
      },
      {
        accessorKey: 'sortOrder',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('bays.columns.sortOrder')} />,
        cell: ({ row }) => (
          <InlineEdit
            readOnly={!canUpdate}
            value={String(row.original.sortOrder)}
            onSave={async (nextSortOrder) => {
              const parsedSortOrder = Number(nextSortOrder.trim())
              if (!Number.isInteger(parsedSortOrder) || parsedSortOrder < 0) {
                toast.error(t('bays.toast.sortOrderInvalid'))
                throw new Error(t('bays.toast.sortOrderInvalid'))
              }

              await runUpdate(
                row.original.id,
                { sortOrder: parsedSortOrder },
                t('bays.toast.sortOrderUpdated'),
                t('bays.toast.updateSortOrderFailed'),
              )
            }}
          />
        ),
      },
    ],
    [canUpdate, runUpdate, t],
  )

  return (
    <div className='space-y-4'>
      {can(access, 'bay.create') ? (
        <div className='flex justify-end'>
          <Button type='button' onClick={() => setCreateOpen(true)}>{t('bays.createButton')}</Button>
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={pagedBays}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('bays.searchPlaceholder')}
        setPagination={setPagination}
        rowBehaviour={{
          getRowAccessibleName: (row) => row.name,
          getRowContextActions: (row) => [
            ...(canUpdate
              ? [
                  {
                    label: row.isActive ? t('legalEntities.table.deactivate') : t('legalEntities.table.reactivate'),
                    onClick: () => {
                      if (row.isActive) {
                        void deactivation.requestDeactivation(row)
                        return
                      }
                      void runUpdate(row.id, { isActive: true }, t('bays.toast.activated'), t('bays.toast.updateStatusFailed'))
                    },
                  },
                ]
              : []),
            ...(!row.isActive && can(access, 'bay.delete')
              ? [
                  {
                    label: t('bays.delete'),
                    destructive: true,
                    onClick: () => setDeleteRequest({ id: row.id, name: row.name }),
                  },
                ]
              : []),
          ],
        }}
        {...tableState}
      />

      <BayDeactivationDialog
        request={deactivation.request}
        onConfirm={deactivation.confirm}
        onCancel={deactivation.cancel}
      />

      <BayDeleteDialog
        request={deleteRequest}
        onConfirm={(request) => {
          setDeleteRequest(null)
          void handleDelete(request.id)
        }}
        onCancel={() => setDeleteRequest(null)}
      />

      <Dialog
        open={createOpen}
        onOpenChange={(next) => {
          setCreateOpen(next)
          setNameError(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('bays.dialog.title')}</DialogTitle>
            <DialogDescription>{t('bays.dialog.description')}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} noValidate className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='bay-name' className={REQUIRED_LABEL_CLASS}>{t('bays.dialog.name')}</Label>
              <Input
                id='bay-name'
                value={formState.name}
                onChange={(event) => {
                  setFormState((previous) => ({ ...previous, name: event.target.value }))
                  setNameError(null)
                }}
                placeholder={t('bays.dialog.namePlaceholder')}
                aria-required
                {...fieldInvalidProps('bay-name-error', nameError)}
              />
              <FieldError id='bay-name-error' message={nameError} />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='bay-kind'>{t('bays.dialog.kind')}</Label>
              <BayKindSelect
                id='bay-kind'
                value={formState.kind}
                label={t('bays.dialog.kind')}
                onChange={(kind) => setFormState((previous) => ({ ...previous, kind }))}
              />
            </div>

            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => setCreateOpen(false)}>
                {t('common:actions.cancel')}
              </Button>
              <Button type='submit' disabled={createMutation.isPending}>
                {createMutation.isPending ? t('bays.dialog.saving') : t('bays.dialog.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
