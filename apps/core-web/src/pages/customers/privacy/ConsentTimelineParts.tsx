import { useTranslation } from 'react-i18next'

import type { CommunicationEventSummary } from '@/api/customer-consent'
import type { PrivacyControllerState, PrivacyReceipt } from '@/api/customer-privacy-declarations'
import { formatDate, formatDateTime } from '@/lib/format'
import { translateEnumWithGenericFallback } from '@/lib/i18n'
import { notAppliedFields, notAppliedReason } from './privacy-declaration-view'
import { PrivacyEvidenceButton } from './PrivacyEvidenceButton'

/** A grant stored without contact point never takes effect (AUT-2816). */
function isGrantWithoutContactPoint(event: CommunicationEventSummary): boolean {
  return event.status === 'GRANTED' && event.channel !== 'POST' && event.has_contact_point === false
}

/** Fassung and shown text of a ledger entry; the text opens on demand so the list stays compact. */
export function TimelineEventDetail({ event }: { event: CommunicationEventSummary }) {
  const { t } = useTranslation('customers')
  const withoutEffect = isGrantWithoutContactPoint(event)
  const signed = event.source === 'SIGNATURE' || event.source === 'PAPER'
  if (!event.text_version && !event.text_snapshot && !signed && !withoutEffect) return null
  return (
    <div className='mt-1 space-y-1 text-xs text-muted-foreground' data-testid='consent-event-detail'>
      {withoutEffect ? (
        <p className='font-medium text-foreground' data-testid='consent-event-no-effect'>
          {t('consent.noEffect')}
        </p>
      ) : null}
      {event.source === 'SIGNATURE' ? <p>{t('privacy.source.signature')}</p> : null}
      {event.source === 'PAPER' ? <p>{t('privacy.source.paper')}</p> : null}
      {event.text_version ? <p>{t('privacy.timeline.version', { version: event.text_version })}</p> : null}
      {event.text_snapshot ? (
        <details>
          <summary className='flex min-h-11 cursor-pointer items-center'>{t('privacy.timeline.showText')}</summary>
          <p className='whitespace-pre-wrap break-words rounded border bg-muted p-2 text-foreground'>{event.text_snapshot}</p>
        </details>
      ) : null}
    </div>
  )
}

/** When a receipt was signed. Paper has only a day, so no time is shown and it is named as the signing day. */
export function TimelineReceiptTime({ receipt }: { receipt: PrivacyReceipt }) {
  const { t } = useTranslation('customers')
  return receipt.source === 'PAPER'
    ? t('privacy.timeline.signedOn', { date: formatDate(receipt.suppliedAt) })
    : formatDateTime(receipt.suppliedAt)
}

/** The receipt of a signed declaration: Fassung, delivery channel, the fields not applied with reason, the proof. */
export function TimelineReceiptDetail({
  customerId,
  state,
  receipt,
}: {
  customerId: string
  state: PrivacyControllerState | undefined
  receipt: PrivacyReceipt
}) {
  const { t } = useTranslation('customers')
  useTranslation('enums')
  const skipped = notAppliedFields(receipt)
  return (
    <div className='space-y-1 text-xs text-muted-foreground' data-testid='consent-receipt-detail'>
      <p className='text-sm font-medium text-foreground'>
        {t('privacy.timeline.receipt', { version: receipt.noticeTextVersion })}
      </p>
      <p>{t('privacy.timeline.receiptNote')}</p>
      {receipt.source === 'PAPER' ? (
        <p data-testid='consent-receipt-paper'>
          {t('privacy.timeline.paperRecordedBy', { name: receipt.recordedByName ?? '—' })}
        </p>
      ) : null}
      {skipped.map((field) => (
        <p key={`${field.purpose}-${field.channel}`}>
          {t('privacy.notApplied.line', {
            purpose: translateEnumWithGenericFallback('consentPurpose', field.purpose),
            channel: translateEnumWithGenericFallback('consentChannel', field.channel),
            reason: notAppliedReason(field.outcome, t),
          })}
        </p>
      ))}
      {state && receipt.signatureRequestId ? (
        <PrivacyEvidenceButton customerId={customerId} state={state} requestId={receipt.signatureRequestId} />
      ) : null}
      {state && receipt.source === 'PAPER' ? (
        <PrivacyEvidenceButton customerId={customerId} state={state} paperReceiptId={receipt.id} />
      ) : null}
    </div>
  )
}
