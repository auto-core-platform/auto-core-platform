import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  approvalRecorded,
  cancelRecordingApproval,
  dismissEstimateApproval,
  proceedWithoutApproval,
  startRecordingApproval,
} from '@/features/workshop/estimate-approval-logic'
import {
  getEstimateApprovalState,
  subscribeEstimateApproval,
  type EstimateApprovalState,
} from '@/features/workshop/estimate-approval-store'

/** The open question and what the advisor can do with it. */
export interface EstimateApprovalControls extends EstimateApprovalState {
  dismiss: () => void
  proceed: (reason: string) => Promise<void>
  recorded: () => Promise<void>
  startRecording: () => void
  cancelRecording: () => void
}

function useEstimateApprovalControls(): EstimateApprovalControls {
  const state = useSyncExternalStore(subscribeEstimateApproval, getEstimateApprovalState)
  return {
    ...state,
    dismiss: dismissEstimateApproval,
    proceed: proceedWithoutApproval,
    recorded: approvalRecorded,
    startRecording: startRecordingApproval,
    cancelRecording: cancelRecordingApproval,
  }
}

// The decision dialog and its mutation load only when the advisor chooses to record the approval.
const RecordApprovalFromGate = lazy(() => import('./RecordApprovalFromGate'))

const STATUS_KEYS = {
  DRAFT: 'estimateGate.status.DRAFT',
  SENT: 'estimateGate.status.SENT',
  DECLINED: 'estimateGate.status.DECLINED',
  EXPIRED: 'estimateGate.status.EXPIRED',
} as const

function EstimateStatusLine({ status }: { status: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  const statusKey = status ? STATUS_KEYS[status as keyof typeof STATUS_KEYS] : undefined
  if (!statusKey) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="estimate-gate-status">
      {t(statusKey)}
    </p>
  )
}

function ReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-2">
      <Label htmlFor="estimate-gate-reason">{t('estimateGate.reasonLabel')}</Label>
      <Input
        id="estimate-gate-reason"
        value={value}
        maxLength={500}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('estimateGate.reasonPlaceholder')}
        className="min-h-11"
      />
    </div>
  )
}

function GateFooter({
  gate,
  withReason,
  reason,
  onAskReason,
}: {
  gate: EstimateApprovalControls
  withReason: boolean
  reason: string
  onAskReason: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
      <Button type="button" variant="outline" className="min-h-11" onClick={gate.dismiss} disabled={gate.busy}>
        {t('estimateGate.cancel')}
      </Button>
      {gate.prompt?.recordableVersion ? (
        <Button type="button" variant="outline" className="min-h-11" onClick={gate.startRecording} disabled={gate.busy}>
          {t('estimateGate.recordApproval')}
        </Button>
      ) : null}
      {withReason ? (
        <Button type="button" className="min-h-11" disabled={gate.busy || reason.length === 0} onClick={() => void gate.proceed(reason)}>
          {t('estimateGate.confirmProceed')}
        </Button>
      ) : (
        <Button type="button" className="min-h-11" onClick={() => onAskReason()}>
          {t('estimateGate.proceedWithoutApproval')}
        </Button>
      )}
    </DialogFooter>
  )
}

function EstimateNotApprovedBody({ gate }: { gate: EstimateApprovalControls }) {
  const { t } = useTranslation('workshop')
  const [reason, setReason] = useState('')
  const [withReason, setWithReason] = useState(false)
  const prompt = gate.prompt

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('estimateGate.title', { number: prompt?.estimateNumber ?? '' })}</DialogTitle>
      </DialogHeader>
      <EstimateStatusLine status={prompt?.status} />
      {withReason ? <ReasonField value={reason} onChange={setReason} /> : null}
      <GateFooter gate={gate} withReason={withReason} reason={reason.trim()} onAskReason={() => setWithReason(true)} />
    </>
  )
}

/** Warns that the estimate was never approved: record the approval, continue with a reason, or cancel. */
export default function EstimateNotApprovedDialog() {
  const gate = useEstimateApprovalControls()
  return (
    <>
      <Dialog open={gate.prompt !== null && !gate.recording} onOpenChange={(open) => !open && gate.dismiss()}>
        <DialogContent className="sm:max-w-xl" aria-describedby={undefined}>
          {gate.prompt ? <EstimateNotApprovedBody gate={gate} /> : null}
        </DialogContent>
      </Dialog>
      {gate.recording ? (
        <Suspense fallback={null}>
          <RecordApprovalFromGate gate={gate} />
        </Suspense>
      ) : null}
    </>
  )
}
