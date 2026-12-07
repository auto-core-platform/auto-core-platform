import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordWorkshopEstimateDecision } from '@/api/workshop-estimates'
import { RecordEstimateDecisionDialog } from '@/components/workshop/RecordEstimateDecisionDialog'
import type { EstimateApprovalControls } from './EstimateNotApprovedDialog'

/** The decision dialog of the estimate card, opened from the warning. Recording the approval repeats the blocked step. */
export default function RecordApprovalFromGate({ gate }: { gate: EstimateApprovalControls }) {
  const { t } = useTranslation('workshop')
  const recordDecision = useRecordWorkshopEstimateDecision()
  const prompt = gate.prompt
  const version = gate.recording ? (prompt?.recordableVersion ?? null) : null
  return (
    <RecordEstimateDecisionDialog
      version={version}
      onClose={gate.cancelRecording}
      onSubmit={async (body) => {
        if (!prompt || !version) return
        await recordDecision.mutateAsync({ orderId: prompt.orderId, versionId: version.id, body })
        toast.success(t('estimateCard.toast.decisionRecorded', { version: version.version }))
        await gate.recorded()
      }}
    />
  )
}
