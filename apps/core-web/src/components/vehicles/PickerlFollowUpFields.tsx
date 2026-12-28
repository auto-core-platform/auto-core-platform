import { useTranslation } from 'react-i18next'
import { FollowUpDayQuickPicks } from '@/components/follow-up/FollowUpDayQuickPicks'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { followUpInDays, PICKERL_NOTE_MAX_LENGTH, type FollowUpDraft } from './pickerl-follow-up'
import { Textarea } from '@/components/ui/textarea'

type PickerlFollowUpFieldsProps = { draft: FollowUpDraft }

/** Optional note and follow-up day with quick picks (AUT-1813). */
export function PickerlFollowUpFields({ draft }: PickerlFollowUpFieldsProps) {
  const { note, setNote: onNoteChange, followUpOn, setFollowUpOn: onFollowUpChange, minFollowUpOn } = draft
  const { t } = useTranslation('vehicles')
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="pickerl-contact-note">{t('pickerlDue.contactDialog.note')}</Label>
        <Textarea
          id="pickerl-contact-note"
          value={note}
          maxLength={PICKERL_NOTE_MAX_LENGTH}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={t('pickerlDue.contactDialog.notePlaceholder')}
          className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="pickerl-contact-follow-up">{t('pickerlDue.contactDialog.followUp')}</Label>
        <FollowUpDayQuickPicks value={followUpOn} onChange={onFollowUpChange} testIdPrefix="pickerl-follow-up" />
        <DateField
          id="pickerl-contact-follow-up"
          value={followUpOn}
          onChange={onFollowUpChange}
          minDate={minFollowUpOn}
        />
      </div>
    </>
  )
}
