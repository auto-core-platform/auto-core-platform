import { Loader2, PhoneOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useBlockEstimateCalls } from '@/api/follow-up'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * Follow-up dialog extra of an estimate (AUT-2539): the purpose limit of the call and the one-click
 * "Kunde will keine Anrufe", which blocks the customer at once (date and member go to the audit log).
 */
export function EstimateNoCallsSection({ versionId, onBlocked }: { versionId: string; onBlocked: () => void }) {
  const { t } = useTranslation('workshop')
  const block = useBlockEstimateCalls()

  const run = async () => {
    try {
      await block.mutateAsync(versionId)
      toast.success(t('estimateList.noCalls.saved'))
      onBlocked()
    } catch (error) {
      toast.error(getErrorMessage(error, t('estimateList.noCalls.error')))
    }
  }

  return (
    <div className="flex items-center gap-2" data-testid="estimate-no-calls-section">
      <Button
        type="button"
        variant="outline"
        className="max-sm:min-h-11"
        disabled={block.isPending}
        data-action-id={ENTITY_ACTION_IDS.estimateNoCalls}
        onClick={() => void run()}
      >
        {block.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PhoneOff className="mr-2 h-4 w-4" />}
        {block.isPending ? t('estimateList.noCalls.saving') : t('estimateList.actions.noCalls')}
      </Button>
      <InfoHint label={t('estimateList.followUpPurposeHintLabel')}>{t('estimateList.followUpPurposeHint')}</InfoHint>
    </div>
  )
}
