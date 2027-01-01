import * as React from 'react'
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
import { visibleEmployeeColumns, whenAllowed } from '@/components/hr/employee-columns'
import { EmployeeAccountCell } from '@/components/hr/EmployeeAccountField'
import { useEmployeeAccounts } from '@/components/hr/employee-account'
import { matchesEmployeeSearch } from '@/components/hr/employee-search'
import { EmployeeListFilters } from '@/components/hr/EmployeeListFilters'
import { matchesStatusFilter, readEmployeeFilters, withEmployeeFilter } from '@/components/hr/employee-list-filters'
import { useEmployeeDetailParam } from '@/components/hr/use-employee-detail-param'
import { NegativeLeaveDialog } from '@/components/hr/NegativeLeaveDialog'
import { useNegativeLeaveConfirm } from '@/components/hr/useNegativeLeaveConfirm'
import { EmployeeDetailSheet } from '@/components/hr/EmployeeDetailSheet'
import { NewEmployeePlannableField } from '@/components/hr/EmployeePlannableField'
import { EMPLOYEE_ROLE_OPTIONS, formatRoleLabel, getLanguageLabel } from '@/components/hr/EmployeeMasterDataSection'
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SOURCE_LANGUAGE_CODES, formatSourceLanguage } from '@/constants/voice-languages'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getEmployeeRowActions } from '@/components/hr/employee-row-actions'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { EmployeeSiteField } from '@/components/hr/EmployeeSiteField'
import { employeeSiteColumns } from '@/components/hr/employee-site-columns'
import { useEmployeeSites } from '@/components/hr/useEmployeeSites'
import { EmployeeDuplicateHint } from '@/components/hr/EmployeeDuplicateHint'
import { useEmployeeDuplicate } from '@/components/hr/useEmployeeDuplicate'
import { EmployeeDeactivateDialog } from '@/components/hr/EmployeeDeactivateDialog'
import { EmployeeActivateDialog } from '@/components/hr/EmployeeActivateDialog'
import {
  defaultFormState,
  type EmployeeFormState,
  leaveDaysInputValue,
  useEmployeeTableActions,
} from '@/components/hr/useEmployeeTableActions'
import {
  scheduleAverageWorkdayMinutes,
} from '@/lib/hr-leave-minutes'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { createHrEmployeeDeactivateAction } from '@/features/actions/hr-actions'
import { canReadEmployeeDetails } from '@/features/actions/action-role-predicates'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useOptionalAuth } from '@/auth/AuthProvider'

type EmployeeTableProps = {
  canEditHr: boolean
  createOpen: boolean
  onCreateOpenChange: (open: boolean) => void
}

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

function leaveDaysOf(employee: Employee, field: 'annualLeaveMinutes' | 'remainingLeaveMinutes') {
  return employee[field] / Math.max(employee.averageWorkdayMinutes, 1)
}

const TEXT_SORT_FIELDS = ['motherLanguageCode', 'hiredOn', 'homeSiteName'] as const

function isTextSortField(field: string): field is (typeof TEXT_SORT_FIELDS)[number] {
  return (TEXT_SORT_FIELDS as readonly string[]).includes(field)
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

    if (isTextSortField(sortField)) {
      const leftValue = left[sortField] ?? ''
      const rightValue = right[sortField] ?? ''
      return direction * leftValue.localeCompare(rightValue)
    }

    if (sortField === 'annualLeaveMinutes' || sortField === 'remainingLeaveMinutes') {
      // The columns show days, and every employee has their own workday length.
      return direction * (leaveDaysOf(left, sortField) - leaveDaysOf(right, sortField))
    }

    return 0
  })
}

function EmployeeName({ name, onOpen }: { name: string; onOpen?: () => void }) {
  const { t } = useTranslation('hr')
  if (!onOpen) return <span className='flex min-h-11 items-center px-1 text-sm font-medium'>{name}</span>
  return (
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
  )
}

function EmployeeNameCell({
  name,
  canEdit,
  onOpen,
  onSave,
}: {
  name: string
  canEdit: boolean
  /** Absent: the name is plain text, there is no detail to open. */
  onOpen?: () => void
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
      <EmployeeName name={name} onOpen={onOpen} />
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

/** Only a deviation is marked: active rows stay empty (AUT-2593). */
function InactiveBadge({ isActive }: { isActive: boolean }) {
  return isActive ? null : <StatusBadge status='INACTIVE' />
}

export function EmployeeTable({ canEditHr, createOpen, onCreateOpenChange }: EmployeeTableProps) {
  const { t } = useTranslation(['hr', 'common'])
  React.useEffect(() => { void ensureNamespaceLoaded('hr') }, [])

  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { status: statusFilter, role: roleFilter, site: siteFilter } = readEmployeeFilters(queryParams.filters)
  const { data: responseData, isLoading, isError, refetch } = useEmployees({
    includeInactive: statusFilter !== 'active',
    role: roleFilter,
    limit: 100,
    fetchAll: true,
  })
  const { columnFilters, setColumnFilters } = tableState
  const changeFilter = React.useCallback(
    (id: 'status' | 'role' | 'site', value: string | undefined) => {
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
  const { employeeId: detailId, openEmployee, closeEmployee } = useEmployeeDetailParam()
  const [deleteTarget, setDeleteTarget] = React.useState<Employee | null>(null)
  const [deactivateTarget, setDeactivateTarget] = React.useState<Employee | null>(null)
  const [activateTarget, setActivateTarget] = React.useState<Employee | null>(null)
  const [roleChangeTarget, setRoleChangeTarget] = React.useState<Employee | null>(null)
  // Open state is separate so the employee name stays in the text while the dialog animates closed.
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [carryoverDays, setCarryoverDays] = React.useState('0')
  const [sheetAllowanceDays, setSheetAllowanceDays] = React.useState('')

  // 404 for somebody of this list: they work at a site the user does not belong to (AUT-4928).
  const sheetScheduleQuery = useEmployeeWorkSchedule(selectedSnapshot?.id ?? null)

  const hasHrEditAccess = canEditHr
  const auth = useOptionalAuth()
  const access = useAccess()
  const canUpdateEmployee = can(access, 'employee.update')
  const canDeleteEmployee = can(access, 'employee.delete')
  const canManageMembers = can(access, 'member.update')
  const canReadDetails = canReadEmployeeDetails(access)
  const accounts = useEmployeeAccounts(canUpdateEmployee)
  const loginAccess = React.useMemo(
    () => ({
      canManageMembers,
      currentUserEmail: auth?.user?.email ?? null,
      currentUserRole: auth?.claims?.role ?? undefined,
      members: accounts.members,
    }),
    [accounts.members, auth?.claims?.role, auth?.user?.email, canManageMembers],
  )
  const accountLabels = accounts.labels
  const employees = React.useMemo(
    () => (responseData?.data ?? []).filter((employee) => matchesStatusFilter(employee, statusFilter)),
    [responseData?.data, statusFilter],
  )
  const sites = useEmployeeSites({
    employees,
    filterValue: siteFilter,
    canReadDetails,
    createOpen,
    chosenSiteId: formState.siteId,
  })
  // Detail reads the live list row by id (fresh server values); the snapshot is only a fallback.
  const selectedEmployee = React.useMemo(
    () => employees.find((employee) => employee.id === selectedSnapshot?.id) ?? selectedSnapshot,
    [employees, selectedSnapshot],
  )
  // Until the schedule is loaded the server-side average of the list keeps the days stable.
  const sheetAvgMinutes = scheduleAverageWorkdayMinutes(sheetScheduleQuery, selectedEmployee?.averageWorkdayMinutes)

  const filteredEmployees = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return sites.rows.filter((employee) => matchesEmployeeSearch(employee, term, t, accountLabels))
  }, [accountLabels, sites.rows, queryParams.search, t])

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

  const showDetails = React.useCallback(
    (employee: Employee) => {
      setSelectedEmployee(employee)
      setCarryoverDays(leaveDaysInputValue(employee.carryoverMinutes, employee.averageWorkdayMinutes))
      setSheetAllowanceDays('')
    },
    [setCarryoverDays, setSelectedEmployee],
  )
  const openDetails = React.useCallback(
    (employee: Employee) => {
      showDetails(employee)
      openEmployee(employee.id)
    },
    [openEmployee, showDetails],
  )

  const handleCreated = openDetails

  const {
    runUpdate,
    handleCreate,
    nameError,
    clearNameError,
    handleDelete,
    handleSaveAllowanceDays,
    handleSaveCarryover,
    handleSaveMaster,
    confirmDeactivate,
    confirmActivate,
    confirmRoleChange,
    pendingUnplanOnly,
    cancelDeactivate,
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
    createSiteId: sites.createSiteId,
    setFormState,
    onCreateOpenChange,
    onCreated: handleCreated,
    sheetAllowanceDays,
    sheetAvgMinutes,
    carryoverDays,
    setCarryoverDays,
  })

  const deactivateAction = React.useMemo(() => createHrEmployeeDeactivateAction(t), [t])
  const deactivateDefinitions = React.useMemo(() => [deactivateAction], [deactivateAction])
  const deactivateContext = React.useMemo(
    () => ({
      onDeactivate: (employeeId: string) => {
        const employee = employees.find((candidate) => candidate.id === employeeId)
        if (employee) setDeactivateTarget(employee)
      },
    }),
    [employees],
  )
  const deactivateRecords = React.useMemo(
    () => pagedEmployees.map(({ id, isActive }) => ({ id, isActive })),
    [pagedEmployees],
  )
  usePublishMountedRecordActions(
    'hr_employee',
    deactivateRecords,
    deactivateDefinitions,
    deactivateContext,
    access,
    t('layout.tabs.employees'),
  )

  const handleSaveLeave = React.useCallback(async () => {
    if (!(await handleSaveAllowanceDays())) return
    setSheetAllowanceDays('')
    await handleSaveCarryover()
  }, [handleSaveAllowanceDays, handleSaveCarryover])
  const negativeLeave = useNegativeLeaveConfirm(selectedEmployee ?? null, sheetAllowanceDays, carryoverDays, sheetAvgMinutes, handleSaveLeave)

  // A link, reload or Back/Forward changes the URL: load that employee once the list is there.
  const listLoaded = responseData !== undefined
  React.useEffect(() => {
    if (!detailId || !listLoaded || selectedSnapshot?.id === detailId) return
    const linked = employees.find((employee) => canReadDetails && employee.id === detailId)
    if (linked) showDetails(linked)
    else closeEmployee()
  }, [canReadDetails, closeEmployee, detailId, employees, listLoaded, selectedSnapshot?.id, showDetails])

  const { duplicate, openDuplicate, reactivateDuplicate } = useEmployeeDuplicate({
    createOpen,
    name: formState.name,
    onCreateOpenChange,
    openDetails,
    runUpdate,
    resetForm: () => setFormState(defaultFormState),
  })

  const columns = React.useMemo<ColumnDef<Employee>[]>(
    () => [
      {
        accessorKey: 'name',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.name')} compact />,
        cell: ({ row }) => (
          <EmployeeNameCell
            name={row.original.name}
            canEdit={canUpdateEmployee}
            onOpen={whenAllowed(canReadDetails, () => openDetails(row.original))}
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
      ...employeeSiteColumns(sites.showList, t),
      {
        accessorKey: 'motherLanguageCode',
        meta: { defaultHidden: true },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.motherLanguage')} />,
        cell: ({ row }) => <span>{getLanguageLabel(row.original.motherLanguageCode, t)}</span>,
      },
      {
        accessorKey: 'isActive',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.active')} compact />,
        cell: ({ row }) => <InactiveBadge isActive={row.original.isActive} />,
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
        meta: { defaultHidden: true, csv: { parts: [{ id: 'days', header: t('employees.columns.leaveDays') }] } },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.leaveDays')} />,
        cell: ({ row }) => (
          <LeaveMinutesSummary
            minutes={row.original.annualLeaveMinutes}
            avgMinutesPerWorkday={row.original.averageWorkdayMinutes}
            csvPart='days'
          />
        ),
      },
      {
        accessorKey: 'remainingLeaveMinutes',
        // CSV: plain number of days (no unit), so Excel reads a number.
        meta: { csv: { parts: [{ id: 'days', header: t('employees.columns.remainingDays') }] } },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.remainingDays')} compact />,
        cell: ({ row }) => (
          <LeaveMinutesSummary
            minutes={row.original.remainingLeaveMinutes}
            avgMinutesPerWorkday={row.original.averageWorkdayMinutes}
            csvPart='days'
          />
        ),
      },
      {
        accessorKey: 'userId',
        // CSV: only the account e-mail (or empty), not the display text with hint and badge.
        meta: { csv: { parts: [{ id: 'email', header: t('employees.columns.login') }] } },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.login')} />,
        cell: ({ row }) => (
          <EmployeeAccountCell
            employee={row.original}
            accountLabels={accountLabels}
          />
        ),
      },
    ],
    [accountLabels, canReadDetails, canUpdateEmployee, openDetails, runUpdate, sites.showList, t],
  )

  return (
    <div className='space-y-4' data-testid='employee-table'>
      <DataTable
        columns={visibleEmployeeColumns(columns, canReadDetails)}
        data={pagedEmployees}
        pageCount={pageCount}
        isLoading={isLoading}
        isError={isError}
        hasUsableData={responseData !== undefined}
        onRetry={() => void refetch()}
        fetchErrorMessage={t('employees.loadFailed')}
        searchPlaceholder={t('employees.searchPlaceholder')}
        suggestionType="employee"
        toolbarFilters={
          <EmployeeListFilters
            status={statusFilter}
            role={roleFilter}
            onStatusChange={(next) => changeFilter('status', next)}
            onRoleChange={(next) => changeFilter('role', next)}
            sites={sites.filterOptions}
            siteId={sites.filter}
            onSiteChange={(next) => changeFilter('site', next)}
          />
        }
        setPagination={setPagination}
        rowBehaviour={{
          onRowClick: whenAllowed(canReadDetails, openDetails),
          getRowContextActions: (row) =>
            getEmployeeRowActions(row, t, {
              canOpen: canReadDetails,
              canUpdate: canUpdateEmployee,
              canDelete: canDeleteEmployee,
              openDetails,
              deactivate: setDeactivateTarget,
              activate: (employee) => {
                if (employee.userId && employee.loginActive === false) {
                  setActivateTarget(employee)
                  return
                }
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
        loginAccess={loginAccess}
        onCancel={() => {
          cancelDeactivate()
          setDeactivateTarget(null)
        }}
        onConfirm={(id, reassignTo, lockLogin) => {
          void confirmDeactivate(id, reassignTo, employees.find((entry) => entry.id === reassignTo)?.name, lockLogin)
          setDeactivateTarget(null)
        }}
      />

      <EmployeeDeactivateDialog
        roleChange
        unplanOnly={pendingUnplanOnly}
        employee={roleChangeTarget}
        onCancel={() => {
          cancelDeactivate()
          setRoleChangeTarget(null)
        }}
        onConfirm={(id, handover) => {
          void confirmRoleChange(id, handover)
          setRoleChangeTarget(null)
        }}
      />

      <EmployeeActivateDialog
        employee={activateTarget}
        canManageMembers={canManageMembers}
        onCancel={() => {
          cancelDeactivate()
          setActivateTarget(null)
        }}
        onConfirm={(id, unlockLogin) => {
          void confirmActivate(id, unlockLogin)
          setActivateTarget(null)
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
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('employees.createDialog.title')}</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleCreate} noValidate className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='employee-name'>{t('employees.createDialog.name')}</Label>
              <Input
                id='employee-name'
                value={formState.name}
                onChange={(event) => {
                  setFormState((previous) => ({ ...previous, name: event.target.value }))
                  if (nameError) clearNameError()
                }}
                placeholder={t('employees.createDialog.namePlaceholder')}
                aria-required='true'
                aria-invalid={nameError ? true : undefined}
                className={nameError ? 'border-destructive' : undefined}
                aria-describedby={nameError ? 'employee-name-error' : undefined}
              />
              {nameError ? (
                <p id='employee-name-error' role='alert' className='text-sm text-destructive'>
                  {nameError}
                </p>
              ) : null}
            </div>

            <div className='space-y-2'>
              <Label htmlFor='employee-role'>{t('employees.createDialog.role')}</Label>
              <Select
                value={formState.role}
                onValueChange={(nextRole) => {
                  setFormState((previous) => ({ ...previous, role: nextRole as EmployeeRole, plannable: undefined }))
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

            <NewEmployeePlannableField role={formState.role} value={formState.plannable} onChange={(plannable) => setFormState((previous) => ({ ...previous, plannable }))} />

            <EmployeeSiteField
              show={sites.showField}
              sites={sites.createOptions}
              value={sites.createSiteId}
              onChange={(siteId) => setFormState((previous) => ({ ...previous, siteId }))}
            />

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
              <DateField
                id='employee-hired-on'
                value={formState.hiredOn}
                disabled={!hasHrEditAccess}
                onChange={(hiredOn) => {
                  setFormState((previous) => ({ ...previous, hiredOn }))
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

            {duplicate && (
              <EmployeeDuplicateHint
                duplicate={duplicate}
                busy={updateMutation.isPending}
                onOpen={openDuplicate}
                onReactivate={reactivateDuplicate}
              />
            )}

            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => onCreateOpenChange(false)}>
                {t('common:actions.cancel')}
              </Button>
              <Button type='submit' disabled={createMutation.isPending || updateMutation.isPending}>
                {createMutation.isPending
                  ? t('employees.createDialog.saving')
                  : duplicate
                    ? t('employees.createDialog.createAnyway')
                    : t('employees.createDialog.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <EmployeeDetailSheet
        open={detailId !== null && selectedEmployee?.id === detailId}
        onOpenChange={(open) => { if (!open) closeEmployee() }}
        employee={selectedEmployee}
        canEdit={hasHrEditAccess}
        canEditMaster={canUpdateEmployee}
        otherSite={sheetScheduleQuery.error?.status === 404}
        accounts={accounts}
        accountError={accountError}
        masterSaving={updateMutation.isPending}
        leaveSaving={updateMutation.isPending || patchLeaveBalanceMutation.isPending}
        avgMinutes={sheetAvgMinutes}
        allowanceDays={sheetAllowanceDays}
        onAllowanceDaysChange={setSheetAllowanceDays}
        carryoverDays={carryoverDays}
        onCarryoverChange={setCarryoverDays}
        onSaveMaster={(draft) =>
          handleSaveMaster(draft, setDeactivateTarget, setActivateTarget, setRoleChangeTarget)
        }
        onSaveLeave={() => void negativeLeave.requestSave()}
      />
      <NegativeLeaveDialog
        remainingMinutes={negativeLeave.pendingRemaining}
        avgMinutes={sheetAvgMinutes}
        onConfirm={() => void negativeLeave.confirm()}
        onCancel={negativeLeave.cancel}
      />
    </div>
  )
}
