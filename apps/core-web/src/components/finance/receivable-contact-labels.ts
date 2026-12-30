import { useTranslation } from 'react-i18next'
import type { CollectionContactOutcome } from '@/api/receivables'

export const COLLECTION_OUTCOMES: readonly CollectionContactOutcome[] = [
  'REACHED',
  'NO_ANSWER',
  'PAYMENT_PROMISED',
  'INVOICE_NOT_RECEIVED',
]

/** Label of a call result. The keys are literal so the i18n check finds them. */
export function useCollectionOutcomeLabel() {
  const { t } = useTranslation('finance')
  return (value: CollectionContactOutcome): string => {
    switch (value) {
      case 'REACHED':
        return t('receivables.contact.outcomes.REACHED')
      case 'NO_ANSWER':
        return t('receivables.contact.outcomes.NO_ANSWER')
      case 'PAYMENT_PROMISED':
        return t('receivables.contact.outcomes.PAYMENT_PROMISED')
      case 'INVOICE_NOT_RECEIVED':
        return t('receivables.contact.outcomes.INVOICE_NOT_RECEIVED')
    }
  }
}
