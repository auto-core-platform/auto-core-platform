import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateOnlineBookingSettings } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { privacyUrlProblem } from './booking-privacy-url'

/** AUT-3794: the privacy notice the public booking page of the active site links to. */
export function BookingPrivacyUrlCard({ url, canManage }: { url: string | null; canManage: boolean }) {
  const { t } = useTranslation(['settings'])
  const updateMutation = useUpdateOnlineBookingSettings()
  const [draft, setDraft] = React.useState(url ?? '')
  React.useEffect(() => setDraft(url ?? ''), [url])

  const problem = privacyUrlProblem(draft, url)
  const reason = problem ? t(`settings:onlineBooking.privacy.${problem}`) : null

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync({ privacyNoticeUrl: draft.trim() || null })
      toast.success(t('settings:onlineBooking.privacy.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  return (
    <section className="space-y-1.5" data-testid="online-booking-privacy">
      <div className="flex items-center gap-1">
        <Label htmlFor="online-booking-privacy-url">{t('settings:onlineBooking.privacy.label')}</Label>
        <InfoHint label={t('settings:onlineBooking.privacy.info')}>{t('settings:onlineBooking.privacy.info')}</InfoHint>
      </div>
      <Input
        id="online-booking-privacy-url"
        type="url"
        inputMode="url"
        placeholder="https://"
        value={draft}
        maxLength={500}
        disabled={!canManage}
        aria-invalid={problem === 'invalid'}
        className="max-sm:min-h-11"
        onChange={(event) => setDraft(event.target.value)}
      />
      {canManage && (
        <>
          <Button
            type="button"
            className="max-sm:min-h-11"
            disabled={updateMutation.isPending || reason !== null}
            aria-describedby={disabledReasonDescribedBy('online-booking-privacy-reason', reason)}
            onClick={handleSave}
          >
            {t('settings:onlineBooking.privacy.save')}
          </Button>
          <DisabledReason id="online-booking-privacy-reason" reason={reason} />
        </>
      )}
    </section>
  )
}
