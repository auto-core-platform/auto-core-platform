import { useMemo } from 'react'
import { useSupplierEInvoiceComparison, type SupplierEInvoiceComparisonLine } from '@/api/supplier-e-invoices'
import type { BillLine } from '../types'
import { hasFileLines } from './line-assignment'

/** What the file says per bill line; without access to the file the lines can still be assigned. */
export function useEInvoiceLineComparison(receiptId: string | null | undefined, lines: BillLine[]) {
  const { data, isLoading } = useSupplierEInvoiceComparison(hasFileLines(lines) ? receiptId : null)
  const byLineNo = useMemo(() => new Map((data ?? []).map((line) => [line.lineNo, line])), [data])
  return {
    isLoading,
    comparisonOf: (line: BillLine): SupplierEInvoiceComparisonLine | undefined =>
      line.eInvoiceLineNo == null ? undefined : byLineNo.get(line.eInvoiceLineNo),
  }
}
