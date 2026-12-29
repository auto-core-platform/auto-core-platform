import { useTranslation } from 'react-i18next'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'

type IntakePickerlNoticeProps = {
  /** MM/YYYY; nothing renders without it. */
  month: string | null
  canAdd: boolean
  checked: boolean
  onChange: (checked: boolean) => void
}

export function IntakePickerlNotice({ month, canAdd, checked, onChange }: IntakePickerlNoticeProps) {
  const { t } = useTranslation('workshop')
  if (!month) return null
  return (
    <Alert data-testid="intake-pickerl-due">
      <AlertTitle as="h3">{t('orderIntake.pickerlDue.due', { month })}</AlertTitle>
      {canAdd ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
          {t('orderIntake.pickerlDue.addTask')}
        </label>
      ) : null}
    </Alert>
  )
}
