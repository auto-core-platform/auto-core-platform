import * as React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { Pencil } from 'lucide-react'
import { toast } from 'sonner'

import {
  type Employee,
  type EmployeeRole,
  useCreateEmployee,
  useDeleteEmployee,
  useEmployees,
  useUpdateEmployee,
} from '@/api/employees'
import { usePatchLeaveBalance, useEmployeeWorkSchedule } from '@/api/hr'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { EmployeeAccountCell, EmployeeAccountField } from '@/components/hr/EmployeeAccountField'
import { EMPLOYEE_ROLE_OPTIONS, EmployeeMasterSection, formatRoleLabel, getLanguageLabel } from '@/components/hr/EmployeeMasterForm'
import { employeeAccountLabel, useEmployeeAccounts } from '@/components/hr/employee-account'
import { EmployeeListFilters } from '@/components/hr/EmployeeListFilters'
import { matchesStatusFilter, readEmployeeFilters, withEmployeeFilter } from '@/components/hr/employee-list-filters'
import { InspectorEvidenceSection } from '@/components/hr/InspectorEvidenceSection'
import { WorkScheduleEditor } from '@/components/hr/WorkScheduleEditor'
import { StatusBadge } from '@/components/status/StatusBadge'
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
import { Button, buttonVariants } from '@/components/ui/button'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { SOURCE_LANGUAGE_CODES, formatSourceLanguage } from '@/constants/voice-languages'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getEmployeeRowActions } from '@/components/hr/employee-row-actions'
import { EmployeeDeactivateDialog } from '@/components/hr/EmployeeDeactivateDialog'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import {
  defaultFormState,
  type EmployeeFormState,
  MIN_LEAVE_MINUTES,
  useEmployeeTableActions,
} from '@/components/hr/useEmployeeTableActions'
import {
  averageExpectedMinutesPerWorkday,
  FALLBACK_AVG_WORKDAY_MINUTES,
} from '@/lib/hr-leave-minutes'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

type EmployeeTableProps = {
  canEditHr: boolean
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

function matchesEmployeeSearch(
  employee: Employee,
  term: string,
  t: TFunction<'hr'>,
  accountLabels: Map<string, string>,
) {
  if (!term) return true

  const haystack = [
    employee.name,
    employee.role,
    formatRoleLabel(employee.role, t),
    employee.isActive ? t('employees.yes') : t('employees.no'),
    String(employee.sortOrder),
    employee.motherLanguageCode ?? '',
    getLanguageLabel(employee.motherLanguageCode, t),
    employee.hiredOn ?? t('employees.notSet'),
    String(employee.annualLeaveMinutes),
    String(employee.remainingLeaveMinutes),
    employee.userId ? (employeeAccountLabel(employee, accountLabels) ?? t('employees.account.linked')) : t('employees.notLinked'),
  ]

  return haystack.some((entry) => entry.toLowerCase().includes(term))
}

function sortEmployees(
  employees: Employee[],
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
) {
  if (!sortField) return employees

  const direction = sortDirection === 'desc' ? -1 : 1

  return [...employees].sort((left, right) => {
    if (sortField === 'name') {
      return direction * left.name.localeCompare(right.name)
    }

    if (sortField === 'role') {
      return direction * left.role.localeCompare(right.role)
    }

    if (sortField === 'isActive') {
      return direction * (Number(left.isActive) - Number(right.isActive))
    }

    if (sortField === 'sortOrder') {
      return direction * (left.sortOrder - right.sortOrder)
    }

    if (sortField === 'userId') {
      return direction * (left.userEmail ?? '').localeCompare(right.userEmail ?? '')
    }

    if (sortField === 'motherLanguageCode' || sortField === 'hiredOn') {
      const leftValue = left[sortField] ?? ''
      const rightValue = right[sortField] ?? ''
      return direction * leftValue.localeCompare(rightValue)
    }

    if (sortField === 'annualLeaveMinutes' || sortField === 'remainingLeaveMinutes') {
      return direction * (left[sortField] - right[sortField])
    }

    return 0
  })
}

function EmployeeNameCell({
  name,
  canEdit,
  onOpen,
  onSave,
}: {
  name: string
  canEdit: boolean
  onOpen: () => void
  onSave: (nextName: string) => Promise<void>
}) {
  const { t } = useTranslation('hr')
  const [renaming, setRenaming] = React.useState(false)
  const [draft, setDraft] = React.useState(name)
  const busyRef = React.useRef(false)

  if (renaming) {
    const commit = () => {
      if (busyRef.current) return
      const next = draft.trim()
      if (next === name) {
        setRenaming(false)
        return
      }
      busyRef.current = true
      void onSave(next)
        .then(
          () => setRenaming(false),
          () => setDraft(name),
        )
        .finally(() => {
          busyRef.current = false
        })
    }
    return (
      <div
        role='presentation'
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Input
          ref={(node) => node?.focus()}
          value={draft}
          aria-label={t('employees.rename')}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
            if (event.key === 'Escape') {
              busyRef.current = true
              setRenaming(false)
            }
          }}
          className='h-11 min-w-[160px]'
        />
      </div>
    )
  }

  return (
    <div className='flex items-center gap-1'>
      <button
        type='button'
        title={t('employees.openDetails')}
        onClick={(event) => {
          event.stopPropagation()
          onOpen()
        }}
        className='min-h-11 min-w-11 rounded-md px-1 text-left text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
      >
        {name}
      </button>
      {canEdit ? (
        <button
          type='button'
          aria-label={t('employees.rename')}
          onClick={(event) => {
            event.stopPropagation()
            busyRef.current = false
            setDraft(name)
            setRenaming(true)
          }}
          className='flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        >
          <Pencil className='h-3.5 w-3.5' />
        </button>
      ) : null}
    </div>
  )
}

export function EmployeeTable({ canEditHr, createOpen, onCreateOpenChange }: EmployeeTableProps) {
  const { t } = useTranslation(['hr', 'common'])
  React.useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { status: statusFilter, role: roleFilter } = readEmployeeFilters(queryParams.filters)
  const { data: responseData, isLoading, isError, refetch } = useEmployees({
    includeInactive: statusFilter !== 'active',
    role: roleFilter,
    limit: 100,
    fetchAll: true,
  })
  const { columnFilters, setColumnFilters } = tableState
  const changeFilter = React.useCallback(
    (id: 'status' | 'role', value: string | undefined) => {
      setColumnFilters(withEmployeeFilter(columnFilters, id, value))
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [columnFilters, setColumnFilters, setPagination],
  )
  const createMutation = useCreateEmployee()
  const updateMutation = useUpdateEmployee()
  const deleteMutation = useDeleteEmployee()
  const patchLeaveBalanceMutation = usePatchLeaveBalance()
  const [formState, setFormState] = React.useState<EmployeeFormState>(defaultFormState)
  const [selectedSnapshot, setSelectedEmployee] = React.useState<Employee | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState<Employee | null>(null)
  const [deactivateTarget, setDeactivateTarget] = React.useState<Employee | null>(null)
  // Open state is separate so the employee name stays in the text while the dialog animates closed.
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [carryoverMinutes, setCarryoverMinutes] = React.useState('0')
  const [sheetAllowanceDays, setSheetAllowanceDays] = React.useState('')

  const sheetScheduleQuery = useEmployeeWorkSchedule(selectedSnapshot?.id ?? null)
  const sheetAvgMinutes = React.useMemo(() => {
    const current = sheetScheduleQuery.data?.current
    if (!current) {
      return FALLBACK_AVG_WORKDAY_MINUTES
    }
    return averageExpectedMinutesPerWorkday(current.days)
  }, [sheetScheduleQuery.data])

  const hasHrEditAccess = canEditHr
  const access = useAccess()
  const canUpdateEmployee = can(access, 'employee.update')
  const canDeleteEmployee = can(access, 'employee.delete')
  const accounts = useEmployeeAccounts(canEditHr)
  const accountLabels = accounts.labels
  const employees = React.useMemo(
    () => (responseData?.data ?? []).filter((employee) => matchesStatusFilter(employee, statusFilter)),
    [responseData?.data, statusFilter],
  )
  // Detail reads the live list row by id (fresh server values); the snapshot is only a fallback.
  const selectedEmployee = React.useMemo(
    () => employees.find((employee) => employee.id === selectedSnapshot?.id) ?? selectedSnapshot,
    [employees, selectedSnapshot],
  )

  const filteredEmployees = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return employees.filter((employee) => matchesEmployeeSearch(employee, term, t, accountLabels))
  }, [accountLabels, employees, queryParams.search, t])

  const sortedEmployees = React.useMemo(
    () => sortEmployees(filteredEmployees, queryParams.sortField, queryParams.sortDirection),
    [filteredEmployees, queryParams.sortDirection, queryParams.sortField],
  )

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedEmployees.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return

    setPagination((previous) => ({
      ...previous,
      pageIndex: pageCount - 1,
    }))
  }, [pageCount, queryParams.page, setPagination])

  const pageStart = (currentPage - 1) * pageSize
  const pagedEmployees = sortedEmployees.slice(pageStart, pageStart + pageSize)

  const {
    runUpdate,
    handleCreate,
    handleDelete,
    handleSaveAllowanceDays,
    handleSaveCarryover,
    handleSaveMasterOrDeactivate,
    confirmDeactivate,
    cancelDeactivate,
    handleAccountChange,
    accountError,
  } = useEmployeeTableActions({
    createMutation,
    updateMutation,
    deleteMutation,
    patchLeaveBalanceMutation,
    hasHrEditAccess,
    selectedEmployee,
    setSelectedEmployee,
    formState,
    setFormState,
    onCreateOpenChange,
    sheetAllowanceDays,
    sheetAvgMinutes,
    carryoverMinutes,
    setCarryoverMinutes,
  })

  const openDetails = React.useCallback(
    (employee: Employee) => {
      setSelectedEmployee(employee)
      setCarryoverMinutes(String(employee.carryoverMinutes))
      setSheetAllowanceDays('')
      setSheetOpen(true)
    },
    [setCarryoverMinutes, setSelectedEmployee],
  )

  const columns = React.useMemo<ColumnDef<Employee>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.name')} compact />,
        cell: ({ row }) => (
          <EmployeeNameCell
            name={row.original.name}
            canEdit={canUpdateEmployee}
            onOpen={() => openDetails(row.original)}
            onSave={async (nextName) => {
              const normalizedName = nextName.trim()
              if (!normalizedName) {
                toast.error(t('employees.validation.nameRequired'))
                throw new Error('Employee name is required')
              }

              await runUpdate(
                row.original.id,
                { name: normalizedName },
                t('employees.toast.updated'),
                t('employees.toast.updateNameFailed'),
              )
            }}
          />
        ),
      },
      {
        accessorKey: 'role',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.role')} compact />,
        cell: ({ row }) => <span>{formatRoleLabel(row.original.role, t)}</span>,
        meta: { mobile: 'subtitle' },
      },
      {
        accessorKey: 'motherLanguageCode',
        meta: { defaultHidden: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.motherLanguage')} />,
        cell: ({ row }) => <span>{getLanguageLabel(row.original.motherLanguageCode, t)}</span>,
      },
      {
        accessorKey: 'isActive',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.active')} compact />,
        cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'ACTIVE' : 'INACTIVE'} />,
        meta: { mobile: 'status' },
      },
      {
        accessorKey: 'sortOrder',
        meta: { defaultHidden: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.sortOrder')} />,
        cell: ({ row }) => <span>{row.original.sortOrder}</span>,
      },
      {
        accessorKey: 'hiredOn',
        meta: { defaultHidden: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.hireDate')} />,
        cell: ({ row }) => <span>{row.original.hiredOn ?? t('employees.notSet')}</span>,
      },
      {
        accessorKey: 'annualLeaveMinutes',
        meta: { defaultHidden: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.leaveMin')} />,
        cell: ({ row }) => <span>{row.original.annualLeaveMinutes}</span>,
      },
      {
        accessorKey: 'remainingLeaveMinutes',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.remainingMin')} compact />,
        cell: ({ row }) => <span>{t('employees.minSuffix', { count: row.original.remainingLeaveMinutes })}</span>,
      },
      {
        accessorKey: 'userId',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.login')} />,
        cell: ({ row }) => (
          <EmployeeAccountCell
            employee={row.original}
            accountLabels={accountLabels}
          />
        ),
      },
    ],
    [accountLabels, canUpdateEmployee, openDetails, runUpdate, t],
  )

  return (
    <div className='space-y-4' data-testid='employee-table'>
      <DataTable
        columns={columns}
        data={pagedEmployees}
        pageCount={pageCount}
        isLoading={isLoading}
        isError={isError}
        hasUsableData={responseData !== undefined}
        onRetry={() => void refetch()}
        fetchErrorMessage={t('employees.loadFailed')}
        searchPlaceholder={t('employees.searchPlaceholder')}
        toolbarFilters={
          <EmployeeListFilters
            status={statusFilter}
            role={roleFilter}
            onStatusChange={(next) => changeFilter('status', next)}
            onRoleChange={(next) => changeFilter('role', next)}
          />
        }
        setPagination={setPagination}
        rowBehaviour={{
          onRowClick: openDetails,
          getRowContextActions: (row) =>
            getEmployeeRowActions(row, t, {
              canUpdate: canUpdateEmployee,
              canDelete: canDeleteEmployee,
              openDetails,
              deactivate: setDeactivateTarget,
              activate: (employee) => {
                void runUpdate(
                  employee.id,
                  { isActive: true },
                  t('employees.toast.activated'),
                  t('employees.toast.updateStatusFailed'),
                ).catch(() => undefined)
              },
              remove: (employee) => {
                setDeleteTarget(employee)
                setDeleteOpen(true)
              },
            }),
        }}
        {...tableState}
      />

      <EmployeeDeactivateDialog
        employee={deactivateTarget}
        onCancel={() => {
          cancelDeactivate()
          setDeactivateTarget(null)
        }}
        onConfirm={(id, reassignTo) => {
          void confirmDeactivate(id, reassignTo)
          setDeactivateTarget(null)
        }}
      />

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('employees.deleteDialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('employees.deleteDialog.body', { name: deleteTarget?.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => {
                if (deleteTarget) void handleDelete(deleteTarget.id)
                setDeleteOpen(false)
              }}
            >
              {t('employees.deletePermanently')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={createOpen} onOpenChange={onCreateOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('employees.createDialog.title')}</DialogTitle>
            <DialogDescription>{t('employees.createDialog.description')}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='employee-name'>{t('employees.createDialog.name')}</Label>
              <Input
                id='employee-name'
                value={formState.name}
                onChange={(event) => {
                  setFormState((previous) => ({ ...previous, name: event.target.value }))
                }}
                placeholder={t('employees.createDialog.namePlaceholder')}
                required
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-role'>{t('employees.createDialog.role')}</Label>
              <Select
                value={formState.role}
                onValueChange={(nextRole) => {
                  setFormState((previous) => ({ ...previous, role: nextRole as EmployeeRole }))
                }}
              >
                <SelectTrigger id='employee-role'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EMPLOYEE_ROLE_OPTIONS.map((role) => (
                    <SelectItem key={role} value={role}>
                      {formatRoleLabel(role, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-sort-order'>{t('employees.createDialog.sortOrder')}</Label>
              <Input
                id='employee-sort-order'
                type='number'
                min={0}
                step={1}
                value={formState.sortOrder}
                onChange={(event) => {
                  setFormState((previous) => ({ ...previous, sortOrder: event.target.value }))
                }}
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-mother-language'>{t('employees.createDialog.motherLanguage')}</Label>
              <Select
                value={formState.motherLanguageCode || '__DEFAULT__'}
                onValueChange={(nextLanguageCode) => {
                  setFormState((previous) => ({
                    ...previous,
                    motherLanguageCode:
                      nextLanguageCode === '__DEFAULT__' ? '' : nextLanguageCode,
                  }))
                }}
              >
                <SelectTrigger id='employee-mother-language'>
                  <SelectValue placeholder={t('employees.languageDefault')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='__DEFAULT__'>{t('employees.languageDefault')}</SelectItem>
                  {SOURCE_LANGUAGE_CODES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {formatSourceLanguage(code)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-hired-on'>{t('employees.createDialog.hireDate')}</Label>
              <Input
                id='employee-hired-on'
                type='date'
                value={formState.hiredOn}
                disabled={!hasHrEditAccess}
                onChange={(event) => {
                  setFormState((previous) => ({ ...previous, hiredOn: event.target.value }))
                }}
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-annual-leave-days'>{t('employees.createDialog.leaveDays')}</Label>
              <Input
                id='employee-annual-leave-days'
                type='number'
                min={0}
                step={0.5}
                placeholder={t('employees.createDialog.leaveDaysPlaceholder')}
                value={formState.annualLeaveDays}
                disabled={!hasHrEditAccess}
                onChange={(event) => {
                  setFormState((previous) => ({
                    ...previous,
                    annualLeaveDays: event.target.value,
                  }))
                }}
              />
            </div>

            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => onCreateOpenChange(false)}>
                {t('common:actions.cancel')}
              </Button>
              <Button type='submit' disabled={createMutation.isPending}>
                {createMutation.isPending ? t('employees.createDialog.saving') : t('employees.createDialog.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side='right' className='w-full overflow-y-auto sm:max-w-xl'>
          <SheetHeader className='mb-6'>
            <SheetTitle>{t('employees.detailSheet.title')}</SheetTitle>
            <SheetDescription>{t('employees.detailSheet.description')}</SheetDescription>
          </SheetHeader>

          {selectedEmployee ? (
            <div className='space-y-6' data-testid='employee-detail-sheet'>
              <div className='space-y-1'>
                <p className='text-sm font-medium text-foreground'>{selectedEmployee.name}</p>
                <p className='text-sm text-muted-foreground'>{formatRoleLabel(selectedEmployee.role, t)}</p>
              </div>

              <EmployeeMasterSection employee={selectedEmployee} canEdit={hasHrEditAccess && canUpdateEmployee} onSave={(patch) => handleSaveMasterOrDeactivate(patch, setDeactivateTarget)} />

              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label>{t('employees.detailSheet.leaveAllowance')}</Label>
                  <p className='text-sm'>
                    <LeaveMinutesSummary
                      minutes={selectedEmployee.annualLeaveMinutes}
                      avgMinutesPerWorkday={sheetAvgMinutes}
                    />
                  </p>
                </div>
                <div className='space-y-1'>
                  <Label>{t('employees.detailSheet.remaining')}</Label>
                  <p className='text-sm'>
                    <LeaveMinutesSummary
                      minutes={selectedEmployee.remainingLeaveMinutes}
                      avgMinutesPerWorkday={sheetAvgMinutes}
                    />
                  </p>
                </div>
                <EmployeeAccountField
                  employee={selectedEmployee}
                  members={accounts.members}
                  membersLoading={accounts.isLoading}
                  membersFailed={accounts.isError}
                  accountLabels={accountLabels}
                  canEdit={hasHrEditAccess && canUpdateEmployee}
                  disabled={updateMutation.isPending}
                  error={accountError}
                  onChange={handleAccountChange}
                />
              </div>

              <WorkScheduleEditor
                employeeId={selectedEmployee.id}
                canEdit={hasHrEditAccess}
                defaultEffectiveFrom={selectedEmployee.hiredOn ?? undefined}
              />

              {hasHrEditAccess ? (
                <InspectorEvidenceSection employeeId={selectedEmployee.id} />
              ) : null}

              {hasHrEditAccess ? (
                <div className='space-y-2'>
                  <Label htmlFor='employee-allowance-days'>{t('employees.detailSheet.allowanceDays')}</Label>
                  <Input
                    id='employee-allowance-days'
                    type='number'
                    min={0}
                    step={0.5}
                    placeholder={t('employees.detailSheet.allowanceDaysPlaceholder')}
                    value={sheetAllowanceDays}
                    onChange={(event) => setSheetAllowanceDays(event.target.value)}
                  />
                  <p className='text-xs text-muted-foreground'>
                    {t('employees.detailSheet.allowanceHint', { minutes: sheetAvgMinutes })}
                  </p>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    disabled={!sheetAllowanceDays.trim() || updateMutation.isPending}
                    onClick={() => void handleSaveAllowanceDays()}
                  >
                    {t('employees.detailSheet.saveAllowance')}
                  </Button>
                </div>
              ) : null}

              <div className='space-y-2'>
                <Label htmlFor='employee-carryover-minutes'>{t('employees.detailSheet.carryover')}</Label>
                <Input
                  id='employee-carryover-minutes'
                  type='number'
                  min={MIN_LEAVE_MINUTES}
                  step={1}
                  value={carryoverMinutes}
                  aria-label={t('employees.detailSheet.carryoverAria')}
                  disabled={!hasHrEditAccess || patchLeaveBalanceMutation.isPending}
                  onChange={(event) => setCarryoverMinutes(event.target.value)}
                />
              </div>

              {hasHrEditAccess ? (
                <SheetFooter>
                  <Button
                    type='button'
                    onClick={() => void handleSaveCarryover()}
                    disabled={patchLeaveBalanceMutation.isPending}
                  >
                    {patchLeaveBalanceMutation.isPending ? t('employees.createDialog.saving') : t('employees.detailSheet.saveLeaveBalance')}
                  </Button>
                </SheetFooter>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
