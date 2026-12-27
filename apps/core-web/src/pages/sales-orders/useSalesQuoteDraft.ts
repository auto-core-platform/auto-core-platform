import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { viennaToday } from '@/lib/remaining-days'
import type { SalesOrderForm } from './sales-order-form'

/**
 * The validity of a new quote: without a day from today on, nothing is saved, so a quote never turns into an
 * order by accident and the server never gets a past day.
 */
export function useSalesQuoteDraft(
  form: UseFormReturn<SalesOrderForm>,
  isQuote: boolean,
  /** The other reasons the page has to hold back the save. */
  isHeld: () => boolean,
) {
  const { t } = useTranslation('sales')
  const validUntil = form.watch('quote_valid_until') ?? ''
  const [unreadable, setUnreadable] = useState(false)
  const invalid = isQuote && (unreadable || validUntil < viennaToday())
  const reason = invalid ? t('orders.quote.validityNeeded') : null
  const invalidRef = useRef(false)
  useLayoutEffect(() => {
    invalidRef.current = reason !== null
  }, [reason])
  const held = useCallback(() => invalidRef.current || isHeld(), [isHeld])
    const title = t(isQuote ? 'orders.quote.createTitle' : 'orders.create.title')
  /** A quote page has no subtitle. */
  const orderOnly = (text: string) => (isQuote ? undefined : text)
  /** The recipient's reason comes first; then the quote's own. */
  const doneReasonAfter = (other: string | null | undefined) => other ?? reason
  return { doneReasonAfter, isQuote, orderOnly, reason, title, isHeld: held, setUnreadable }
}
