import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { createAttendanceAddBreakAction, type AttendanceBreakRecord } from '@/features/actions/hr-attendance-break-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'

const MISSING: AttendanceBreakRecord = { breakMissing: true }

/** "Pause nachtragen" next to the break hint; the button and Cmd+K run the same registry action (AUT-3006). */
export function AddBreakButton({ onAddBreak }: { onAddBreak: () => void }) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const definitions = useMemo(() => [createAttendanceAddBreakAction(t)], [t])
  const runContext = useMemo(() => ({ onAddBreak }), [onAddBreak])
  usePublishPageActions(definitions, MISSING, runContext, access)
  return (
    <RegistryActionButton
      action={definitions[0]}
      record={MISSING}
      runContext={runContext}
      access={access}
      size='sm'
      className='min-h-11'
      showIcon={false}
      data-testid='summary-add-break'
    />
  )
}
