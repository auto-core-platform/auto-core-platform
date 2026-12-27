import { useCallback, useLayoutEffect, useRef } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { viennaToday } from '@/lib/remaining-days'
import type { SalesOrderForm } from './sales-order-form'

/**
 * The validity of a new quote: without a day from today on, nothing is saved, so a quote never turns into an
 * order by accident and the server never gets a past day.
 */
export function useSalesQuoteDraft(form: UseFormReturn<SalesOrderForm>, isQuote: boolean, isHeld: () => boolean) {
  const { t } = useTranslation('sales')
  const validUntil = form.watch('quote_valid_until') ?? ''
  const reason = isQuote && validUntil < viennaToday() ? t('orders.quote.validityNeeded') : null
  const invalidRef = useRef(false)
  useLayoutEffect(() => {
    invalidRef.current = reason !== null
  }, [reason])
  const held = useCallback(() => invalidRef.current || isHeld(), [isHeld])
  return { reason, isHeld: held }
}
