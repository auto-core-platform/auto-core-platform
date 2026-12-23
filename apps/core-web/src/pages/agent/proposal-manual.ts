import { generatePath } from 'react-router-dom'
import type { AgentProposal } from '@/api/agent-proposals'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** The system never executes a manual-only proposal, so EXECUTED means a person marked it done. */
export function isManuallyCompleted(proposal: AgentProposal): boolean {
  return proposal.tier === 'HUMAN_ONLY' && proposal.status === 'EXECUTED'
}

export type ManualTargetKind = 'invoice' | 'order' | 'salesOrder' | 'vehicle' | 'customer'

export type ManualTarget = { kind: ManualTargetKind; path: string }

const TARGET_PATTERNS: Record<ManualTargetKind, string> = {
  invoice: APP_ROUTE_PATHS.salesInvoiceDetail,
  order: APP_ROUTE_PATHS.workshopOrderDetail,
  salesOrder: APP_ROUTE_PATHS.salesOrderDetail,
  vehicle: APP_ROUTE_PATHS.vehicleDetail,
  customer: APP_ROUTE_PATHS.customerDetail,
}

const payloadString = (proposal: AgentProposal, key: string): string | undefined => {
  const value = (proposal.payload_json as Record<string, unknown> | null)?.[key]
  return typeof value === 'string' ? value : undefined
}

/** The record where the work of a manual-only proposal is done; the most specific one wins. */
export function resolveManualTarget(proposal: AgentProposal): ManualTarget | null {
  const context = proposal.subject_context
  const candidates: Array<[ManualTargetKind, string | undefined]> = [
    ['invoice', context?.invoice?.id ?? payloadString(proposal, 'invoice_id')],
    ['order', proposal.workshop_order_summary?.id ?? context?.order?.id],
    ['salesOrder', payloadString(proposal, 'sales_order_id')],
    ['vehicle', context?.vehicle?.id],
    ['customer', context?.customer?.id ?? context?.holder?.id],
  ]
  for (const [kind, id] of candidates) {
    if (id) return { kind, path: generatePath(TARGET_PATTERNS[kind], { id }) }
  }
  return null
}
