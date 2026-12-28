import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { followUpInDays } from '@/components/vehicles/pickerl-follow-up'

/** "Morgen", "In 1 Woche" and "Entfernen" of a resubmission day, the same in every contact dialog (AUT-3672). */
export function FollowUpDayQuickPicks({
  value,
  onChange,
  testIdPrefix = 'follow-up',
}: {
  value: string
  onChange: (iso: string) => void
  testIdPrefix?: string
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        data-action-exempt="ui-state"
        data-testid={`${testIdPrefix}-tomorrow`}
        onClick={() => onChange(followUpInDays(1))}
      >
        {t('pickerlDue.contactDialog.followUpTomorrow')}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        data-action-exempt="ui-state"
        data-testid={`${testIdPrefix}-week`}
        onClick={() => onChange(followUpInDays(7))}
      >
        {t('pickerlDue.contactDialog.followUpWeek')}
      </Button>
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => onChange('')}
        >
          {t('pickerlDue.contactDialog.followUpClear')}
        </Button>
      ) : null}
    </div>
  )
}
