import type { Access } from '@/access/access'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import type { HrPageActionContext } from '@/features/actions/hr-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'

type LeaveYearSwitcherProps = {
  year: number
  previous: EntityActionDefinition<object, HrPageActionContext>
  next: EntityActionDefinition<object, HrPageActionContext>
  runContext: HrPageActionContext
  access: Access
}

/** Own year picker of "Mein Urlaub"; independent of the team calendar month. */
export function LeaveYearSwitcher({ year, previous, next, runContext, access }: LeaveYearSwitcherProps) {
  const buttonProps = { record: {}, runContext, access, variant: 'outline', size: 'sm', showIcon: false } as const
  return (
    <div className='flex items-center gap-2 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11'>
      <RegistryActionButton action={previous} label='‹' aria-label={previous.label} {...buttonProps} />
      <span className='min-w-12 text-center text-sm font-medium' data-testid='leave-year'>{year}</span>
      <RegistryActionButton action={next} label='›' aria-label={next.label} {...buttonProps} />
    </div>
  )
}
