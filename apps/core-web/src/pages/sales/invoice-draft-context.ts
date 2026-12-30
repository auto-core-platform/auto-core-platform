import { createContext, use } from 'react'
import type { CreateInvoicePayload } from '@/api/sales'
import type { Invoice } from '@/api/types'
import type { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import type { useInvoiceDraftAutosave } from './useInvoiceDraftAutosave'

/** What is typed in the draft right now. It changes with every key press, so only the parts that show it read it. */
export interface InvoiceDraftState {
  invoice: Invoice
  editor: ReturnType<typeof useInvoiceEditor>
  autosave: ReturnType<typeof useInvoiceDraftAutosave>
  readOnly: boolean
  buildPayload: () => CreateInvoicePayload | null
  draftNotesRef: { current: string | undefined }
  onRemoveLine: (index: number) => void
  onOpenPartSearch: (index: number) => void
}

export const InvoiceDraftContext = createContext<InvoiceDraftState | null>(null)

export function useInvoiceDraft(): InvoiceDraftState {
  const draft = use(InvoiceDraftContext)
  if (!draft) throw new Error('useInvoiceDraft needs an InvoiceDraftContext')
  return draft
}
