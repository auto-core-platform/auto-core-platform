import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import type { PurchaseInvoice } from '@/api/types'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatCurrency } from '@/lib/format'

type BankMismatch = NonNullable<SupplierEInvoiceDetail['bankMismatch']>

export function EInvoiceWarning({ children }: { children: ReactNode }) {
  return (
    <Alert className="border-warning text-warning [&>svg]:text-warning">
      <TriangleAlert className="h-4 w-4" aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

/** The file names another account than the supplier record; both arrive masked. */
export function EInvoiceBankWarning({ mismatch }: { mismatch: BankMismatch }) {
  const { t } = useTranslation('finance')
  const file = mismatch.unknownIbans.join(', ')
  return (
    <EInvoiceWarning>
      {mismatch.vendorIban
        ? t('purchaseBills.eInvoice.bank.other', { file, vendor: mismatch.vendorIban })
        : t('purchaseBills.eInvoice.bank.noneStored', { file })}
    </EInvoiceWarning>
  )
}

/** Amount already paid and the rest to pay, as the file says. */
export function EInvoicePrepaidNote({ prepaid, payable }: { prepaid: string | null; payable: string | null }) {
  const { t } = useTranslation('finance')
  if (!Number(prepaid)) return null
  return (
    <EInvoiceWarning>
      <p>{t('purchaseBills.eInvoice.prepaid', { amount: formatCurrency(prepaid) })}</p>
      {payable !== null && <p>{t('purchaseBills.eInvoice.payable', { amount: formatCurrency(payable) })}</p>}
    </EInvoiceWarning>
  )
}

/** What to check before a linked bill is paid. A failed check is named, never left out. */
export function EInvoicePaymentNotice({
  invoice,
}: {
  invoice: Partial<Pick<PurchaseInvoice, 'e_invoice' | 'supplier_e_invoice_receipt_id'>>
}) {
  const { t } = useTranslation('finance')
  const { e_invoice: file } = invoice
  if (!file) {
    return invoice.supplier_e_invoice_receipt_id ? (
      <EInvoiceWarning>{t('purchaseBills.eInvoice.bank.notChecked')}</EInvoiceWarning>
    ) : null
  }
  const bank = file.bank_mismatch
  return (
    <>
      {bank && <EInvoiceBankWarning mismatch={{ vendorIban: bank.vendor_iban, unknownIbans: bank.unknown_ibans }} />}
      <EInvoicePrepaidNote prepaid={file.prepaid_amount} payable={file.payable_amount} />
    </>
  )
}
