import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { canOverridePayerReferences } from '@/access/legacy-roles'
import { useAuthSession } from '@/api/auth-session'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export type PayerReferenceMissing = { orderNumber: boolean; approval: boolean }

type Props = { missing?: PayerReferenceMissing; onReasonChange?: (reason: string) => void }

function MissingBlock({ missing, onReasonChange }: Required<Props>) {
  const { t } = useTranslation('workshop')
  const canOverride = canOverridePayerReferences(useAuthSession().data?.activeRole)
  const [reason, setReason] = useState('')
  return (
    <div className='mb-3 space-y-2 rounded-md border border-destructive p-3 text-sm' data-testid='payer-issue-block'>
      <ul>
        {missing.orderNumber && <li>{t('payerApproval.missingOrderNumber')}</li>}
        {missing.approval && <li>{t('payerApproval.missingApproval')}</li>}
      </ul>
      {canOverride ? (
        <div className='space-y-1'>
          <Label htmlFor='payer-override-reason'>{t('payerApproval.overrideReason')}</Label>
          <Input
            id='payer-override-reason'
            className='min-h-11'
            maxLength={500}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              onReasonChange(event.target.value.trim())
            }}
          />
        </div>
      ) : (
        <p className='text-destructive'>{t('payerApproval.ownerAdminOnly')}</p>
      )}
    </div>
  )
}

/** AUT-4588: what the invoice lacks for this payer; owner and admin may give a reason and go on. */
export function PayerReferenceIssueControl({ missing, onReasonChange }: Props) {
  if (!onReasonChange || !(missing?.orderNumber || missing?.approval)) return null
  return <MissingBlock missing={missing} onReasonChange={onReasonChange} />
}
