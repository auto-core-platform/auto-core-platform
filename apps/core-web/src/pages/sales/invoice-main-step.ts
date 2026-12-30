/** The steps of an invoice that can come next. */
export type InvoiceMainStep = 'issueInOrder' | 'switchSite' | 'register' | 'send' | 'transfer' | 'handover'

interface InvoiceSituation {
  /** What the invoice allows now and the member may run. */
  offered: Readonly<Record<InvoiceMainStep, boolean>>
  /** Still open although it is due on the invoice day. */
  dueNow: boolean
  /** Issued, but no delivery of any kind yet. */
  neverSent: boolean
  /** Past its due date: then the money counts, not the letter. */
  overdue: boolean
  /** Payments or deliveries are still loading: better no button than one that changes under the mouse. */
  loading: boolean
}

type Rule = { step: InvoiceMainStep; when?: (situation: InvoiceSituation) => boolean }

/** From the most to the least urgent; the register stands twice, because money due now comes before sending. */
const RULES: readonly Rule[] = [
  { step: 'issueInOrder' },
  { step: 'switchSite' },
  { step: 'register', when: ({ dueNow, loading }) => dueNow && !loading },
  { step: 'send', when: ({ neverSent, overdue, loading }) => neverSent && !overdue && !loading },
  { step: 'register', when: ({ loading }) => !loading },
  { step: 'transfer', when: ({ loading }) => !loading },
  { step: 'handover', when: ({ loading }) => !loading },
]

/** The one main button of the invoice page: the first match counts, a step the member may not run is skipped. */
export function invoiceMainStep(situation: InvoiceSituation): InvoiceMainStep | null {
  return RULES.find(({ step, when }) => situation.offered[step] && (when?.(situation) ?? true))?.step ?? null
}
