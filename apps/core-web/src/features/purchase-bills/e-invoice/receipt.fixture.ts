import type { SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'

/** Received e-invoice for tests (synthetic data): one clear supplier, nothing open. */
export function receipt(change: Partial<SupplierEInvoiceDetail>): SupplierEInvoiceDetail {
  return {
    id: 'receipt-1',
    status: 'VALID',
    filename: 'rechnung.xml',
    mediaType: 'application/xml',
    hasXml: true,
    findings: [],
    facts: {
      sellerName: 'Teile Beispiel GmbH',
      sellerVatId: 'ATU12345678',
      invoiceNumber: 'RE-4302',
      issueDate: '2026-12-01',
      grandTotal: '120.00',
      currency: 'EUR',
    },
    purchaseInvoiceId: null,
    hasContent: true,
    vendorSuggestion: 'ONE',
    suggestedVendorId: 'vendor-1',
    sellerMismatch: null,
    bankMismatch: null,
    prepaidAmount: null,
    payableAmount: null,
    existingBill: null,
    draftConfirmations: [],
    attachConfirmations: [],
    ...change,
  } as SupplierEInvoiceDetail
}
