import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { type Employee, useEmployees } from '@/api/employees'
import { findDuplicateEmployee } from '@/components/hr/employee-duplicate'
import type { useEmployeeTableActions } from '@/components/hr/useEmployeeTableActions'

type UseEmployeeDuplicateOptions = {
  createOpen: boolean
  name: string
  onCreateOpenChange: (open: boolean) => void
  openDetails: (employee: Employee) => void
  runUpdate: ReturnType<typeof useEmployeeTableActions>['runUpdate']
  resetForm: () => void
}

/** Duplicate-name check of the create dialog against the tenant roster incl. inactive people (fetched only while open). */
export function useEmployeeDuplicate({
  createOpen,
  name,
  onCreateOpenChange,
  openDetails,
  runUpdate,
  resetForm,
}: UseEmployeeDuplicateOptions) {
  const { t } = useTranslation('hr')
  const { data } = useEmployees({ includeInactive: true, limit: 100, fetchAll: true, enabled: createOpen })
  const duplicate = React.useMemo(
    () => (createOpen ? findDuplicateEmployee(name, data?.data ?? []) : null),
    [createOpen, name, data?.data],
  )
  const openDuplicate = React.useCallback(
    (employee: Employee) => {
      onCreateOpenChange(false)
      openDetails(employee)
    },
    [onCreateOpenChange, openDetails],
  )
  const reactivateDuplicate = React.useCallback(
    (employee: Employee) => {
      void runUpdate(employee.id, { isActive: true }, t('employees.toast.activated'), t('employees.toast.updateStatusFailed'))
        .then(() => {
          resetForm()
          onCreateOpenChange(false)
        })
        .catch(() => undefined)
    },
    [onCreateOpenChange, resetForm, runUpdate, t],
  )
  return { duplicate, openDuplicate, reactivateDuplicate }
}
