import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import { EmployeeDetailSection } from '@/components/hr/EmployeeDetailSection'
import { EmployeeLeaveSection } from '@/components/hr/EmployeeLeaveSection'
import { EmployeeMasterDataSection } from '@/components/hr/EmployeeMasterDataSection'
import { EmployeeProductivitySection } from '@/components/hr/EmployeeProductivitySection'
import type { useEmployeeAccounts } from '@/components/hr/employee-account'
import {
  CLEAN_SECTIONS,
  isLeaveDraftDirty,
  type DirtySections,
  type EmployeeSection,
  type MasterDraft,
} from '@/components/hr/employee-detail-drafts'
import { InspectorEvidenceSection } from '@/components/hr/InspectorEvidenceSection'
import { WorkScheduleEditor } from '@/components/hr/WorkScheduleEditor'
import { UnsavedChangesDialog } from '@/components/hr/UnsavedChangesDialog'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'

type EmployeeDetailSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  employee: Employee | null
  canEdit: boolean
  /** Name, role, language, active and order need `employee.update`; hire date and leave need HR edit access. */
  canEditMaster: boolean
  /** The employee works at a site the user does not belong to: the API refuses schedule and leave (AUT-4928). */
  otherSite: boolean
  accounts: ReturnType<typeof useEmployeeAccounts>
  accountError: string | null
  masterSaving: boolean
  leaveSaving: boolean
  avgMinutes: number
  allowanceDays: string
  onAllowanceDaysChange: (value: string) => void
  carryoverDays: string
  onCarryoverChange: (value: string) => void
  onSaveMaster: (draft: MasterDraft) => Promise<boolean>
  onSaveLeave: () => void
}

/** Unsaved-input flags per section; master data and schedule report theirs, leave is derived by the parent. */
function useDirtySections(leaveDirty: boolean) {
  const [reported, setReported] = React.useState<DirtySections>(CLEAN_SECTIONS)
  const report = React.useCallback(
    (section: EmployeeSection, dirty: boolean) =>
      setReported((current) => (current[section] === dirty ? current : { ...current, [section]: dirty })),
    [],
  )
  const reportMaster = React.useCallback((dirty: boolean) => report('master', dirty), [report])
  const reportProductivity = React.useCallback((dirty: boolean) => report('productivity', dirty), [report])
  const reportSchedule = React.useCallback((dirty: boolean) => report('schedule', dirty), [report])
  const [serviceDateDirty, setServiceDateDirty] = React.useState(false)
  const reset = React.useCallback(() => {
    setReported(CLEAN_SECTIONS)
    setServiceDateDirty(false)
  }, [])
  const dirty: DirtySections = { ...reported, leave: leaveDirty || serviceDateDirty }
  return {
    dirty,
    anyDirty: Object.values(dirty).some(Boolean),
    reportMaster,
    reportProductivity,
    reportSchedule,
    reportServiceDate: setServiceDateDirty,
    reset,
  }
}

function EmployeeEvidenceSection({ employeeId, visible }: { employeeId: string; visible: boolean }) {
  const { t } = useTranslation('hr')
  if (!visible) return null
  return (
    <EmployeeDetailSection id='evidence' title={t('employees.detailSheet.sections.evidence')} dirty={false}>
      <InspectorEvidenceSection employeeId={employeeId} />
    </EmployeeDetailSection>
  )
}

function EmployeeProductivityDetailSection({
  employeeId,
  plannable,
  canEdit,
  dirty,
  onDirtyChange,
}: {
  employeeId: string
  plannable: boolean
  canEdit: boolean
  dirty: boolean
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t } = useTranslation('hr')
  return (
    <EmployeeDetailSection id='productivity' title={t('employees.detailSheet.sections.productivity')} dirty={dirty} lazy>
      <EmployeeProductivitySection key={employeeId} employeeId={employeeId} plannable={plannable} canEdit={canEdit} onDirtyChange={onDirtyChange} />
    </EmployeeDetailSection>
  )
}

type SectionProps = Omit<EmployeeDetailSheetProps, 'open' | 'onOpenChange' | 'employee'>

function EmployeeDetailSections({
  employee,
  canEdit,
  canEditMaster,
  otherSite,
  accounts,
  accountError,
  masterSaving,
  leaveSaving,
  avgMinutes,
  allowanceDays,
  onAllowanceDaysChange,
  carryoverDays,
  onCarryoverChange,
  onSaveMaster,
  onSaveLeave,
  dirty,
  report,
}: SectionProps & {
  employee: Employee
  dirty: DirtySections
  report: Record<'master' | 'productivity' | 'schedule' | 'serviceDate', (dirty: boolean) => void>
}) {
  const { t } = useTranslation('hr')
  return (
    <div className='space-y-4' data-testid='employee-detail-sheet'>
      <EmployeeDetailSection
        id='master'
        title={t('employees.detailSheet.sections.master')}
        dirty={dirty.master}
        defaultOpen
      >
        <EmployeeMasterDataSection
          key={employee.id}
          employee={employee}
          canEdit={canEditMaster}
          canEditHiredOn={canEdit}
          saving={masterSaving}
          accounts={accounts}
          accountError={accountError}
          onDirtyChange={report.master}
          onSave={onSaveMaster}
        />
      </EmployeeDetailSection>

      <EmployeeProductivityDetailSection
        employeeId={employee.id}
        plannable={employee.plannable}
        canEdit={canEditMaster}
        dirty={dirty.productivity}
        onDirtyChange={report.productivity}
      />

      {otherSite ? (
        <p className='text-sm text-muted-foreground' data-testid='employee-other-site'>
          {t('employees.detailSheet.otherSite')}
        </p>
      ) : (
        <>
          <EmployeeDetailSection
            id='schedule'
            title={t('employees.detailSheet.sections.schedule')}
            dirty={dirty.schedule}
          >
            <WorkScheduleEditor
              key={employee.id}
              employeeId={employee.id}
              canEdit={canEdit}
              defaultEffectiveFrom={employee.hiredOn ?? undefined}
              onDirtyChange={report.schedule}
            />
          </EmployeeDetailSection>

          <EmployeeDetailSection id='leave' title={t('employees.detailSheet.sections.leave')} dirty={dirty.leave}>
            <EmployeeLeaveSection
              employee={employee}
              canEdit={canEdit}
              saving={leaveSaving}
              avgMinutes={avgMinutes}
              allowanceDays={allowanceDays}
              onAllowanceDaysChange={onAllowanceDaysChange}
              carryoverDays={carryoverDays}
              onCarryoverChange={onCarryoverChange}
              dirty={dirty.leave}
              onSave={onSaveLeave}
              onServiceDateDirtyChange={report.serviceDate}
            />
          </EmployeeDetailSection>
        </>
      )}

      <EmployeeEvidenceSection employeeId={employee.id} visible={canEdit} />
    </div>
  )
}

/** Sections with one save button each; closing with unsaved input asks first. */
export function EmployeeDetailSheet({ open, onOpenChange, employee, ...sectionProps }: EmployeeDetailSheetProps) {
  const { t } = useTranslation('hr')
  const { dirty, anyDirty, reportMaster, reportProductivity, reportSchedule, reportServiceDate, reset } = useDirtySections(
    employee && sectionProps.canEdit
      ? isLeaveDraftDirty(sectionProps.allowanceDays, sectionProps.carryoverDays, employee, employee.averageWorkdayMinutes)
      : false,
  )
  const [confirmClose, setConfirmClose] = React.useState(false)

  const handleOpenChange = (next: boolean) => {
    if (!next && anyDirty) {
      setConfirmClose(true)
      return
    }
    onOpenChange(next)
  }

  const discard = () => {
    setConfirmClose(false)
    reset()
    onOpenChange(false)
  }

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent side='right' aria-describedby={undefined} className='w-full overflow-y-auto sm:max-w-2xl'>
          <SheetHeader className='mb-6'>
            <SheetTitle>{t('employees.detailSheet.title')}</SheetTitle>
          </SheetHeader>

          {employee ? (
            <EmployeeDetailSections
              {...sectionProps}
              employee={employee}
              dirty={dirty}
              report={{
                master: reportMaster,
                productivity: reportProductivity,
                schedule: reportSchedule,
                serviceDate: reportServiceDate,
              }}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <UnsavedChangesDialog open={confirmClose} onOpenChange={setConfirmClose} onDiscard={discard} />
    </>
  )
}
