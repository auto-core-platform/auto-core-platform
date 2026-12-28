import { useTranslation } from 'react-i18next'
import type { PublicEstimateDeclineReason } from '@/api/public-estimate-approvals'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const REASONS: PublicEstimateDeclineReason[] = ['TOO_EXPENSIVE', 'LATER', 'ELSEWHERE']
const MAX_COMMENT_LENGTH = 500

export interface DeclineReasonValue {
  reason: PublicEstimateDeclineReason | null
  comment: string
}

/** Optional reason for declining; tapping the chosen reason again clears it. */
export function DeclineReasonFields({
  value,
  disabled,
  onChange,
}: {
  value: DeclineReasonValue
  disabled: boolean
  onChange: (value: DeclineReasonValue) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      <p className='text-sm font-medium'>{t('publicEstimateApproval.declineReason.label')}</p>
      <ToggleGroup
        type='single'
        variant='outline'
        className='flex-wrap justify-start'
        aria-label={t('publicEstimateApproval.declineReason.label')}
        disabled={disabled}
        value={value.reason ?? ''}
        onValueChange={(next) => onChange({ ...value, reason: (next as PublicEstimateDeclineReason) || null })}
      >
        {REASONS.map((reason) => (
          <ToggleGroupItem
            key={reason}
            value={reason}
            className='min-h-11 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground'
          >
            {t(`publicEstimateApproval.declineReason.${reason}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className='space-y-1'>
        <Label htmlFor='decline-comment'>{t('publicEstimateApproval.declineReason.comment')}</Label>
        <Textarea
          id='decline-comment'
          value={value.comment}
          maxLength={MAX_COMMENT_LENGTH}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, comment: event.target.value })}
        />
      </div>
    </div>
  )
}
