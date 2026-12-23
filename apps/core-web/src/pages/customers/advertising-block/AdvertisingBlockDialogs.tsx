import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { BlockFlag, BlockRemoval } from '@/api/customer-advertising-block'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { removalMissingKey } from './removal-rules'

type ConfirmFooterProps = {
  actionId: string
  confirmLabel: string
  cancelLabel: string
  pending: boolean
  reason: string | null
  onCancel: () => void
  onConfirm: () => void
}

function ConfirmFooter({ actionId, confirmLabel, cancelLabel, pending, reason, onCancel, onConfirm }: ConfirmFooterProps) {
  const reasonId = `${actionId}-reason`
  return (
    <DialogFooter className='items-end gap-2 sm:items-start'>
      <Button type='button' variant='outline' className='min-h-11' onClick={onCancel} data-action-exempt='ui-state'>
        {cancelLabel}
      </Button>
      <div className='flex flex-col items-end gap-1'>
        <Button
          type='button'
          className='min-h-11'
          data-action-id={actionId}
          disabled={pending || reason !== null}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </DialogFooter>
  )
}

export function SetBlockDialog({
  pending,
  onClose,
  onConfirm,
}: {
  pending: boolean
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('customers')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('advertisingBlock.setTitle')}</DialogTitle>
        </DialogHeader>
        <p className='text-sm'>{t('advertisingBlock.setText')}</p>
        <ConfirmFooter
          actionId={ENTITY_ACTION_IDS.customerSetAdvertisingBlock}
          confirmLabel={t('advertisingBlock.set')}
          cancelLabel={t('advertisingBlock.cancel')}
          pending={pending}
          reason={null}
          onCancel={onClose}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  )
}

const REMOVE_ACTION_IDS: Record<BlockFlag, string> = {
  mail_stop: ENTITY_ACTION_IDS.customerRemoveAdvertisingBlock,
  privacy_objection: ENTITY_ACTION_IDS.customerLiftPrivacyObjection,
}

export function RemoveBlockDialog({
  flag,
  consentEventId,
  pending,
  onClose,
  onConfirm,
}: {
  flag: BlockFlag
  /** A proven consent recorded after the block; offered as evidence and preselected. */
  consentEventId: string | null
  pending: boolean
  onClose: () => void
  onConfirm: (removal: BlockRemoval) => void
}) {
  const { t } = useTranslation('customers')
  const [reason, setReason] = useState('')
  const [useConsent, setUseConsent] = useState(true)
  const consentId = useConsent ? consentEventId : null
  const missingKey = removalMissingKey(flag, reason, consentId)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t(`advertisingBlock.${flag}.removeTitle`)}</DialogTitle>
        </DialogHeader>
        <p className='text-sm'>
          {t(consentEventId ? `advertisingBlock.${flag}.stillApplies` : `advertisingBlock.${flag}.rule`)}
        </p>
        {consentEventId ? (
          <div className='flex min-h-11 items-center gap-3'>
            <Checkbox id='block-use-consent' checked={useConsent} onCheckedChange={(value) => setUseConsent(value === true)} />
            <Label htmlFor='block-use-consent' className='flex min-h-11 flex-1 items-center text-sm'>
              {t('advertisingBlock.useConsent')}
            </Label>
          </div>
        ) : null}
        <div className='space-y-1'>
          <Label htmlFor='block-reason'>
            {t(flag === 'privacy_objection' ? 'advertisingBlock.reasonRequired' : 'advertisingBlock.reason')}
          </Label>
          <Textarea
            id='block-reason'
            maxLength={500}
            aria-required={flag === 'privacy_objection'}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <ConfirmFooter
          actionId={REMOVE_ACTION_IDS[flag]}
          confirmLabel={t(`advertisingBlock.${flag}.remove`)}
          cancelLabel={t('advertisingBlock.keep')}
          pending={pending}
          reason={missingKey ? t(missingKey) : null}
          onCancel={onClose}
          onConfirm={() =>
            onConfirm({
              ...(reason.trim() ? { reason: reason.trim() } : {}),
              ...(consentId ? { consent_event_id: consentId } : {}),
            })
          }
        />
      </DialogContent>
    </Dialog>
  )
}
