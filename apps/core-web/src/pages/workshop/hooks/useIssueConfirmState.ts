import { useState } from 'react'
import type { Invoice } from '@/api/types'
import type { IssueInvoiceTotals } from '../components/IssueInvoiceConfirmDialog'

/** Open/confirming state of the issue confirmation, kept out of the checkout hook. */
export function useIssueConfirmState() {
  const [isOpen, setIsOpen] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  return { isOpen, setIsOpen, isConfirming, setIsConfirming }
}

/** Props of the issue dialog; busy covers the discount save and the issue request. */
export function buildIssueDialogProps(params: {
  isOpen: boolean
  isConfirming: boolean
  issuePending: boolean
  invoice: Invoice | null | undefined
  totals: IssueInvoiceTotals
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  return {
    open: params.isOpen,
    invoice: params.invoice,
    totals: params.totals,
    isIssuing: params.isConfirming || params.issuePending,
    onCancel: params.onCancel,
    onConfirm: () => void params.onConfirm(),
  }
}
