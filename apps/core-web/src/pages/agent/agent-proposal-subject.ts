import type { TFunction } from 'i18next'
import { formatCurrency, formatPercent, formatSlotRange } from '@/lib/format'
import type { AgentProposal } from '@/api/agent-proposals'
import {
  formatCustomerProposalFieldName,
  formatProposalFieldValue,
  formatProposalFieldWarning,
  parseCustomerProposalDiff,
} from './agent-proposal-customer-preview'

type Payload = Record<string, unknown>

/** A named record of the card with the place it opens. */
export type SubjectLink = {
  key: 'customer' | 'holder' | 'vehicle' | 'order' | 'invoice'
  label: string
  value: string
  entity: 'Customer' | 'Vehicle' | 'WorkshopOrder' | 'Invoice'
  id: string
}

/** A field of the proposal: old value (when known) and new value. */
export type SubjectChange = {
  field: string
  label: string
  before: string | null
  after: string | null
  warning: string | null
}

/** A plain "label: value" fact (date, bay, issue, recipient, sum). */
export type SubjectFact = { key: string; label: string; value: string }

/** What a proposal card names about the thing the supervisor approves. */
export type ProposalSubject = {
  links: SubjectLink[]
  changes: SubjectChange[]
  facts: SubjectFact[]
  reason: string | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | null => {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

const ADDRESS_KEYS = ['street', 'zip', 'city', 'country'] as const

/** Flat `field → value` list of a payload section; the address is split into `address.*`. */
function flattenFields(section: unknown): Array<[string, string]> {
  if (!isRecord(section)) return []
  const rows: Array<[string, string]> = []
  for (const [field, value] of Object.entries(section)) {
    if (field === 'address' || field === 'default_bill_to_customer_id') continue
    const shown = text(value)
    if (shown) rows.push([field, shown])
  }
  const address = section.address
  if (isRecord(address)) {
    for (const key of ADDRESS_KEYS) {
      const shown = text(address[key])
      if (shown) rows.push([`address.${key}`, shown])
    }
  }
  return rows
}

function buildLinks(proposal: AgentProposal, t: TFunction<'agent'>): SubjectLink[] {
  const context = proposal.subject_context
  if (!context) return []
  const links: SubjectLink[] = []
  const add = (
    key: SubjectLink['key'],
    label: string,
    entity: SubjectLink['entity'],
    target: { id: string; label: string } | null,
  ) => {
    if (target) links.push({ key, label, value: target.label, entity, id: target.id })
  }
  add('customer', t('approvals.customer'), 'Customer', context.customer)
  add('holder', t('approvals.subject.holder'), 'Customer', context.holder)
  add('vehicle', t('approvals.vehicle'), 'Vehicle', context.vehicle)
  add('order', t('approvals.orderNumber'), 'WorkshopOrder', context.order)
  add('invoice', t('approvals.subject.invoice'), 'Invoice', context.invoice)
  return links
}

function fieldLabel(field: string, t: TFunction<'agent'>): string {
  return field === 'owner_customer_id'
    ? t('approvals.subject.holder')
    : formatCustomerProposalFieldName(field)
}

/** Plain value of a field; a holder id is shown by name, never as a UUID. */
function displayValue(
  field: string,
  value: string | null,
  proposal: AgentProposal,
): string | null {
  if (field !== 'owner_customer_id') return value
  return value ? (proposal.subject_context?.holder?.label ?? null) : null
}

function buildChanges(
  proposal: AgentProposal,
  payload: Payload,
  t: TFunction<'agent'>,
): SubjectChange[] {
  const action = proposal.action_type
  const isUpdate = action === 'customer.update' || action === 'vehicle.update'
  const isCreate = action === 'customer.create' || action === 'vehicle.create'
  if (!isUpdate && !isCreate) return []
  const diff = parseCustomerProposalDiff(proposal.preview_json)
  // The stored current values are the "before" of a pending proposal only; a decided card shows the new value alone.
  const current =
    proposal.status === 'PENDING' ? (proposal.subject_context?.customer_current ?? {}) : {}
  const rows = flattenFields(isUpdate ? payload.changes : payload.fields)
  return rows.flatMap(([field, after]) => {
    const entry = diff.find((candidate) => candidate.field === field)
    const before =
      action === 'customer.update' ? (current[field] ?? null) : (entry?.before ?? null)
    const shownAfter = displayValue(field, after, proposal)
    if (shownAfter === null) return []
    return [
      {
        field,
        label: fieldLabel(field, t),
        before: formatProposalFieldValue(field, displayValue(field, before, proposal)),
        after: formatProposalFieldValue(field, shownAfter),
        // A pending card names warnings in its warning box above the buttons.
        warning:
          proposal.status !== 'PENDING' && entry?.warning ? formatProposalFieldWarning(entry.warning) : null,
      },
    ]
  })
}

/** The first record found under `preview` or `result` of a stored preview. */
function previewSection(previewJson: unknown): Record<string, unknown> | null {
  if (!isRecord(previewJson)) return null
  for (const key of ['preview', 'result']) {
    const section = previewJson[key]
    if (isRecord(section)) return section
  }
  return null
}

function bookingFacts(
  proposal: AgentProposal,
  payload: Payload,
  t: TFunction<'agent'>,
): SubjectFact[] {
  const start = text(payload.scheduled_start_at)
  const end = text(payload.scheduled_end_at)
  const facts: SubjectFact[] = []
  if (start && end) {
    facts.push({ key: 'when', label: t('approvals.subject.when'), value: formatSlotRange(start, end) })
  }
  const bay = proposal.subject_context?.bay_name
  if (bay) facts.push({ key: 'bay', label: t('approvals.subject.bay'), value: bay })
  const issue = text(payload.reported_issue) ?? text(payload.notes)
  if (issue) facts.push({ key: 'issue', label: t('approvals.subject.issue'), value: issue })
  return facts
}

function invoiceDraftFacts(proposal: AgentProposal, t: TFunction<'agent'>): SubjectFact[] {
  const section = previewSection(proposal.preview_json)
  const facts: SubjectFact[] = []
  const recipient = section && isRecord(section.recipient) ? text(section.recipient.name) : null
  if (recipient) {
    facts.push({ key: 'recipient', label: t('approvals.subject.recipient'), value: recipient })
  }
  const totals = section && isRecord(section.totals) ? section.totals : null
  const gross = totals ? Number(totals.gross) : Number.NaN
  if (Number.isFinite(gross)) {
    facts.push({
      key: 'sum',
      label: t('approvals.subject.sumGross'),
      value: formatCurrency(gross),
    })
  }
  return facts
}

function noticeFacts(payload: Payload, t: TFunction<'agent'>): SubjectFact[] {
  const facts: SubjectFact[] = []
  const title = text(payload.title)
  const body = text(payload.body)
  if (title) facts.push({ key: 'title', label: t('approvals.subject.noticeTitle'), value: title })
  if (body) facts.push({ key: 'body', label: t('approvals.subject.noticeText'), value: body })
  return facts
}

function percentFact(payload: Payload, t: TFunction<'agent'>): SubjectFact[] {
  const percent = payload.percent ?? payload.discount_percent
  return typeof percent === 'number'
    ? [{ key: 'percent', label: t('approvals.subject.percent'), value: formatPercent(percent) }]
    : []
}

function buildFacts(
  proposal: AgentProposal,
  payload: Payload,
  t: TFunction<'agent'>,
): SubjectFact[] {
  switch (proposal.action_type) {
    case 'workshop.booking_package':
      return bookingFacts(proposal, payload, t)
    case 'invoice.create_draft_from_workshop_order':
      return invoiceDraftFacts(proposal, t)
    case 'vehicle_notice.create':
      return noticeFacts(payload, t)
    default:
      return percentFact(payload, t)
  }
}

/**
 * Who or what a proposal affects, what changes (old → new) and why, read from
 * the payload and the names the API resolved. Null when the card has nothing
 * more to say than its title.
 */
export function buildProposalSubject(
  proposal: AgentProposal,
  t: TFunction<'agent'>,
): ProposalSubject | null {
  const payload = isRecord(proposal.payload_json) ? proposal.payload_json : {}
  const changes = buildChanges(proposal, payload, t)
  const holderInChanges = changes.some((change) => change.field === 'owner_customer_id')
  const subject: ProposalSubject = {
    // A holder change row already names the holder; the link would repeat the line.
    links: buildLinks(proposal, t).filter((link) => !(holderInChanges && link.key === 'holder')),
    changes,
    facts: buildFacts(proposal, payload, t),
    reason: text(payload.reason),
  }
  const isEmpty =
    subject.links.length === 0 &&
    subject.changes.length === 0 &&
    subject.facts.length === 0 &&
    subject.reason === null
  return isEmpty ? null : subject
}
