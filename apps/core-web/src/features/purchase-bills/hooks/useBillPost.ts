import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PurchaseInvoice } from '@/api/types'
import { formatCurrency } from '@/lib/format'
import { billPostFlags, eInvoicePostFlags } from '../post-rounding'
import { useBillPostCopy } from './useBillPostCopy'

type LinkedBill = Partial<Pick<PurchaseInvoice, 'e_invoice'>> & {
  lines?: ReadonlyArray<{ assignment_open?: boolean }>
}

/**
 * Question, button, flags and blocks of the post dialog. For a bill with an e-invoice the server says what kind of
 * difference it is (AUT-4302), because the file rounds the tax per rate; other bills keep their own rule.
 */
export function useBillPost(invoice: LinkedBill | undefined, difference: number | null, open: boolean) {
  const { t } = useTranslation('finance')
  const [reason, setReason] = useState('')
  const copy = useBillPostCopy(difference)
  useEffect(() => {
    if (!open) setReason('')
  }, [open])

  const file = invoice?.e_invoice
  if (!file) return { ...copy, flags: billPostFlags(difference), blockedReason: null, reasonField: null }

  const kind = file.difference_kind
  // File minus bill, like the difference in the form.
  const amount = { difference: formatCurrency(file.difference) }
  const text = {
    NONE: { description: t('purchaseBills.form.postConfirmDescription'), postLabel: t('actions.postBill') },
    ROUNDING: {
      description: t('purchaseBills.eInvoice.post.rounding', amount),
      postLabel: t('purchaseBills.form.postRound'),
    },
    REASON_REQUIRED: {
      description: t('purchaseBills.eInvoice.post.different', amount),
      postLabel: t('actions.postBill'),
    },
  }[kind]
  const needsReason = kind === 'REASON_REQUIRED'
  const openLines = (invoice.lines ?? []).filter((line) => line.assignment_open).length
  const missingReason = needsReason && !reason.trim() ? t('purchaseBills.eInvoice.post.reasonFirst') : null
  return {
    ...text,
    flags: eInvoicePostFlags(kind, reason),
    blockedReason: openLines ? t('purchaseBills.eInvoice.post.openLines', { count: openLines }) : missingReason,
    reasonField: needsReason ? { value: reason, onChange: setReason } : null,
  }
}
