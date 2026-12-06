import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { scrollToEstimateCard } from '@/features/workshop/estimate-not-approved'
import {
  EstimateApprovalContext,
  useEstimateApprovalGate,
  type EstimateApprovalGate,
} from '../hooks/useEstimateApprovalGate'

function EstimateNotApprovedBody({ gate }: { gate: EstimateApprovalGate }) {
  const { t } = useTranslation('workshop')
  const [reason, setReason] = useState('')
  const [withReason, setWithReason] = useState(false)
  const trimmed = reason.trim()

  const recordApproval = () => {
    gate.dismiss()
    scrollToEstimateCard()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('estimateGate.title', { number: gate.prompt?.estimateNumber ?? '' })}</DialogTitle>
      </DialogHeader>
      {withReason ? (
        <div className="space-y-2">
          <Label htmlFor="estimate-gate-reason">{t('estimateGate.reasonLabel')}</Label>
          <Input
            id="estimate-gate-reason"
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('estimateGate.reasonPlaceholder')}
            className="min-h-11"
          />
        </div>
      ) : null}
      <DialogFooter className="flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" className="min-h-11" onClick={gate.dismiss} disabled={gate.busy}>
          {t('estimateGate.cancel')}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={recordApproval} disabled={gate.busy}>
          {t('estimateGate.recordApproval')}
        </Button>
        {withReason ? (
          <Button
            type="button"
            className="min-h-11"
            disabled={gate.busy || trimmed.length === 0}
            onClick={() => void gate.proceed(trimmed)}
          >
            {t('estimateGate.confirmProceed')}
          </Button>
        ) : (
          <Button type="button" className="min-h-11" onClick={() => setWithReason(true)}>
            {t('estimateGate.proceedWithoutApproval')}
          </Button>
        )}
      </DialogFooter>
    </>
  )
}

/** Warns that the estimate was never approved: record the approval, continue with a reason, or cancel. */
export function EstimateNotApprovedDialog({ gate }: { gate: EstimateApprovalGate }) {
  return (
    <Dialog open={gate.prompt !== null} onOpenChange={(open) => !open && gate.dismiss()}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        {gate.prompt ? <EstimateNotApprovedBody gate={gate} /> : null}
      </DialogContent>
    </Dialog>
  )
}

/** Holds the open estimate question of the order page and shows it, wherever a step is refused. */
export function EstimateApprovalProvider({ children }: { children: ReactNode }) {
  const gate = useEstimateApprovalGate()
  return (
    <EstimateApprovalContext.Provider value={gate}>
      {children}
      <EstimateNotApprovedDialog gate={gate} />
    </EstimateApprovalContext.Provider>
  )
}
