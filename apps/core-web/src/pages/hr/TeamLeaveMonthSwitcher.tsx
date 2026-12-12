import type { Access } from '@/access/access'
import type { createHrLeavePageActions, HrPageActionContext } from '@/features/actions/hr-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { formatMonthYear } from '@/lib/format'

type TeamLeaveMonthSwitcherProps = {
  month: string
  actions: ReturnType<typeof createHrLeavePageActions>
  runContext: HrPageActionContext
  access: Access
}

function formatMonthLabel(month: string): string {
  const [yearText, monthText] = month.split('-')
  return formatMonthYear(new Date(Date.UTC(Number(yearText), Number(monthText) - 1, 1)), 'UTC')
}

/** Month switch of the team calendar: "Vormonat", the month, "Heute" and "Folgemonat". */
export function TeamLeaveMonthSwitcher({ month, actions, runContext, access }: TeamLeaveMonthSwitcherProps) {
  const buttonProps = { record: {}, runContext, access, variant: 'outline', size: 'sm', showIcon: false } as const
  return (
    <div className='flex items-center gap-2 max-sm:flex-wrap max-sm:[&_button]:min-h-11'>
      <RegistryActionButton action={actions.previousMonth} {...buttonProps} />
      <span className='min-w-36 text-center text-sm font-medium'>{formatMonthLabel(month)}</span>
      <RegistryActionButton action={actions.currentMonth} {...buttonProps} />
      <RegistryActionButton action={actions.nextMonth} {...buttonProps} />
    </div>
  )
}
