import { useCallback, useRef, useState } from 'react'
import type { MissingCustomerField } from '@/lib/customer-identity-error'
import type { InvoiceSettingsNotice } from '@/lib/invoice-settings-notice'
import type { Invoice } from '@/api/types'
import type { IssueInvoiceTotals } from '../components/IssueInvoiceConfirmDialog'

/** Open/confirming state of the issue confirmation, kept out of the checkout hook. */
export function useIssueConfirmState() {
  const [isOpen, setIsOpen] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [missingFields, setMissingFields] = useState<MissingCustomerField[]>([])
  const [settingsNotice, setSettingsNotice] = useState<InvoiceSettingsNotice | null>(null)
  const requestRunning = useRef(false)
  /** The save-then-confirm request is a single flight: false when one already runs (a second click joins it). */
  const beginRequest = useCallback(() => {
    if (requestRunning.current) return false
    requestRunning.current = true
    return true
  }, [])
  const endRequest = useCallback(() => {
    requestRunning.current = false
  }, [])
  return { isOpen, setIsOpen, isConfirming, setIsConfirming, missingFields, setMissingFields, settingsNotice, setSettingsNotice, beginRequest, endRequest }
}

/**
 * Totals shown in the issue dialog: the invoice's own total_net/tax/gross (what will be issued).
 * The client-side order-line totals are only a fallback while the invoice has no usable totals.
 */
export function resolveIssueDialogTotals(
  invoice: Invoice | null | undefined,
  clientTotals: IssueInvoiceTotals,
): IssueInvoiceTotals {
  const net = parseAmount(invoice?.total_net)
  const tax = parseAmount(invoice?.total_tax)
  const gross = parseAmount(invoice?.total_gross)
  if (net === null || tax === null || gross === null) return clientTotals
  return { discount: clientTotals.discount, net, tax, gross }
}

function parseAmount(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Props of the issue dialog; busy covers the discount save and the issue request. */
export function buildIssueDialogProps(params: {
  isOpen: boolean
  isConfirming: boolean
  issuePending: boolean
  invoice: Invoice | null | undefined
  totals: IssueInvoiceTotals
  missingFields: MissingCustomerField[]
  settingsNotice: InvoiceSettingsNotice | null
  onCancel: () => void
  onConfirm: () => Promise<void>
}) {
  return {
    open: params.isOpen,
    invoice: params.invoice,
    totals: params.totals,
    isIssuing: params.isConfirming || params.issuePending,
    missingFields: params.missingFields,
    settingsNotice: params.settingsNotice,
    onCancel: params.onCancel,
    onConfirm: () => void params.onConfirm(),
  }
}
