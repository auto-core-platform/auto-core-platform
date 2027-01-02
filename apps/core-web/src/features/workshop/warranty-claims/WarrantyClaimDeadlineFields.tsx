import { useTranslation } from 'react-i18next'
import type { WarrantyClaimStatus } from '@/api/types'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { useSiteDay } from '@/hooks/use-site-day'
import { isFollowUpOverdue, isSubmitByOverdue } from './warranty-claim-deadlines'

type Props = {
  status: WarrantyClaimStatus
  submitByDate: string
  followUpDate: string
  disabled: boolean
  onChange: (patch: { submitByDate?: string; followUpDate?: string }) => void
}

/** AUT-4231: the two optional days the business sets itself; the system prescribes none. */
export function WarrantyClaimDeadlineFields({ status, submitByDate, followUpDate, disabled, onChange }: Props) {
  const { t } = useTranslation('workshop')
  const today = useSiteDay()
  const overdue = t('warrantyOverview.overdue')
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor="warranty-claim-submit-by">{t('warrantyOverview.columns.submitBy')}</Label>
        <DateField
          id="warranty-claim-submit-by"
          value={submitByDate}
          disabled={disabled}
          onChange={(value) => onChange({ submitByDate: value })}
        />
        {isSubmitByOverdue({ status, submitByDate }, today) ? (
          <p className="text-sm font-semibold text-destructive">{overdue}</p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="warranty-claim-follow-up">{t('warrantyOverview.columns.followUp')}</Label>
        <DateField
          id="warranty-claim-follow-up"
          value={followUpDate}
          disabled={disabled}
          onChange={(value) => onChange({ followUpDate: value })}
        />
        {isFollowUpOverdue({ status, followUpDate }, today) ? (
          <p className="text-sm font-semibold text-destructive">{overdue}</p>
        ) : null}
      </div>
    </div>
  )
}
