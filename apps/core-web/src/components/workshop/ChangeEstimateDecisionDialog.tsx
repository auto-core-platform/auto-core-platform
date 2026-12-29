import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRevokeWorkshopEstimateDecision, type WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  describeApproval,
  messageForErrorCode,
  needsCustomerRevocation,
  revokeDecisionErrorMessages,
} from '@/features/workshop/workshop-estimate-decision'
import { getErrorCode } from '@/lib/error-utils'

const REASON_MAX_LENGTH = 500

type Approval = NonNullable<WorkshopEstimateVersionSummary['approval']>

/** "Entscheidung ändern": the recorded decision is withdrawn with a reason, and the version waits for approval again. */
export function ChangeEstimateDecisionDialog({
  orderId,
  version,
  onClose,
}: {
  orderId: string
  version: WorkshopEstimateVersionSummary | null
  onClose: () => void
}) {
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        {version?.approval && (
          <ChangeForm key={version.approval.id} orderId={orderId} version={version} approval={version.approval} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function useRevoke(orderId: string, version: WorkshopEstimateVersionSummary, onClose: () => void) {
  const { t } = useTranslation('workshop')
  const revoke = useRevokeWorkshopEstimateDecision()
  const [error, setError] = useState<string | null>(null)
  const run = async (body: { approval_id: string; reason: string; revoked_by_customer: boolean }) => {
    setError(null)
    try {
      await revoke.mutateAsync({ orderId, versionId: version.id, body })
      const toastKey = version.approval?.without_send ? 'decisionRevokedUnsent' : 'decisionRevoked'
      toast.success(t(`estimateCard.toast.${toastKey}`, { version: version.version }))
      onClose()
    } catch (caught: unknown) {
      setError(
        messageForErrorCode(revokeDecisionErrorMessages(), getErrorCode(caught), t('estimateDecision.change.submitFailed')),
      )
    }
  }
  return { submitting: revoke.isPending, error, run }
}

function ChangeForm({
  orderId,
  version,
  approval,
  onClose,
}: {
  orderId: string
  version: WorkshopEstimateVersionSummary
  approval: Approval
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [reason, setReason] = useState('')
  const [byCustomer, setByCustomer] = useState(false)
  const { submitting, error, run } = useRevoke(orderId, version, onClose)
  const customerRequired = needsCustomerRevocation(approval)
  const blocker =
    reason.trim() === '' ? 'blockedReason' : customerRequired && !byCustomer ? 'blockedCustomer' : null
  const blockedText = blocker ? t(`estimateDecision.change.${blocker}`) : null
  const title = t('estimateDecision.change.title', { version: version.version })

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (blocker !== null || submitting) return
        void run({ approval_id: approval.id, reason: reason.trim(), revoked_by_customer: byCustomer })
      }}
    >
      <DialogHeader>
        <div className="flex items-center gap-2">
          <DialogTitle>{title}</DialogTitle>
          <InfoHint label={t('estimateDecision.change.hintLabel')}>{t(approval.without_send ? 'estimateDecision.change.effectUnsent' : 'estimateDecision.change.effect')}</InfoHint>
        </div>
      </DialogHeader>
      <p className="text-sm">{describeApproval(approval)}</p>

      <div className="space-y-2">
        <Label htmlFor="revoke-reason">{t('estimateDecision.change.reason')}</Label>
        <Textarea
          id="revoke-reason"
          data-dialog-autofocus
          aria-required="true"
          maxLength={REASON_MAX_LENGTH}
          className="text-base md:text-sm"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>

      <label htmlFor="revoke-by-customer" className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox
          id="revoke-by-customer"
          className="h-6 w-6"
          checked={byCustomer}
          aria-required={customerRequired}
          onCheckedChange={(value) => setByCustomer(value === true)}
        />
        <span>{t('estimateDecision.change.byCustomer')}</span>
      </label>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onClose} disabled={submitting}>
          {t('estimateDecision.change.cancel')}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            type="submit"
            className="min-h-11"
            disabled={blocker !== null || submitting}
            aria-describedby={disabledReasonDescribedBy('revoke-blocked', blockedText)}
          >
            {t('estimateDecision.change.submit')}
          </Button>
          <DisabledReason id="revoke-blocked" reason={blockedText} className="text-center" />
        </div>
      </DialogFooter>
    </form>
  )
}
