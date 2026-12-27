import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { isRoundableDifference } from '../post-rounding'

/** Question and button text of the post dialog, depending on the difference to the document total. */
export function useBillPostCopy(difference: number | null): { description: string; postLabel: string } {
  const { t } = useTranslation('finance')
  if (!difference) {
    return { description: t('purchaseBills.form.postConfirmDescription'), postLabel: t('actions.postBill') }
  }
  const values = { difference: formatCurrency(difference) }
  return isRoundableDifference(difference)
    ? { description: t('purchaseBills.form.postRoundDescription', values), postLabel: t('purchaseBills.form.postRound') }
    : { description: t('purchaseBills.form.postDifferenceDescription', values), postLabel: t('purchaseBills.form.postAnyway') }
}
