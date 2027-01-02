import type {
  UpdateWarrantyClaimPayload,
  WarrantyClaim,
  WarrantyClaimLine,
  WarrantyClaimStatus,
  WarrantyClaimType,
  WorkshopLineItemType,
  WorkshopTask,
} from '@/api/types'
import { taskLineNet } from '@/components/workshop/task-line-item-edits'
import { formatCurrency } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import { roundCents } from '@/lib/money'

export const WARRANTY_CLAIM_TYPES: WarrantyClaimType[] = ['GARANTIE', 'KULANZ', 'GEWAEHRLEISTUNG']

export const WARRANTY_CLAIM_STATUS_FILTER_VALUES: ReadonlyArray<WarrantyClaimStatus | 'all'> = [
  'all',
  'DRAFT',
  'SUBMITTED_EXTERNALLY',
  'APPROVED',
  'REJECTED',
  'CLOSED',
]

export function warrantyClaimTypeOptions() {
  return WARRANTY_CLAIM_TYPES.map((value) => ({
    value,
    label: i18n.t(`warranty.type.${value}`, { ns: 'workshop' }),
  }))
}

export function warrantyClaimStatusFilterOptions() {
  return WARRANTY_CLAIM_STATUS_FILTER_VALUES.map((value) => ({
    value,
    label: i18n.t(`warranty.statusFilter.${value}`, { ns: 'workshop' }),
  }))
}

/** Same look as the other multi-line inputs in the workshop UI. */
export const TEXTAREA_CLASS_NAME =
  `flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${mobileFieldTextClass}`

const TYPE_FILE_SLUGS: Record<WarrantyClaimType, string> = {
  GARANTIE: 'garantie',
  KULANZ: 'kulanz',
  GEWAEHRLEISTUNG: 'gewaehrleistung',
}

/** Status changes the backend accepts from each status. Mirrors the transition table on the API. */
export function availableStatusChanges(
  status: WarrantyClaimStatus,
): ReadonlyArray<Exclude<WarrantyClaimStatus, 'DRAFT'>> {
  switch (status) {
    case 'DRAFT':
      return ['SUBMITTED_EXTERNALLY', 'CLOSED']
    case 'SUBMITTED_EXTERNALLY':
      return ['APPROVED', 'REJECTED', 'CLOSED']
    case 'APPROVED':
    case 'REJECTED':
      return ['CLOSED']
    case 'CLOSED':
      return []
  }
}

export function warrantyClaimTypeLabel(type: WarrantyClaimType): string {
  return i18n.t(`warranty.type.${type}`, { ns: 'workshop' })
}

/** Only DRAFT content is editable. Reference and decision fields stay editable until CLOSED. */
export function isWarrantyClaimContentEditable(status: WarrantyClaimStatus): boolean {
  return status === 'DRAFT'
}

export function isWarrantyClaimMetadataEditable(status: WarrantyClaimStatus): boolean {
  return status !== 'CLOSED'
}

export type WarrantyClaimDraft = {
  type: WarrantyClaimType
  complaint: string
  causeCorrection: string
  claimedAmount: string
  lineItemIds: string[]
  externalReference: string
  decisionDate: string
  decisionNote: string
  /** AUT-4231 */
  submitByDate: string
  followUpDate: string
  /** AUT-4583: values of the brand's claim fields. */
  data: Record<string, string>
  causingPartLineItemId: string
  mainLabourLineItemId: string
  approvedAmount: string
  /** AUT-4229: who bears the difference of a partial approval; empty while open. */
  differenceBearer: NonNullable<WarrantyClaim['differenceBearer']> | ''
}

export function draftFromClaim(claim: WarrantyClaim): WarrantyClaimDraft {
  return {
    type: claim.type,
    complaint: claim.complaint ?? '',
    causeCorrection: claim.causeCorrection ?? '',
    claimedAmount: claim.claimedAmountNet ?? '',
    lineItemIds: claim.lines.map((line) => line.workshopTaskLineItemId),
    externalReference: claim.externalReference ?? '',
    decisionDate: claim.decisionDate ?? '',
    decisionNote: claim.decisionNote ?? '',
    submitByDate: claim.submitByDate ?? '',
    followUpDate: claim.followUpDate ?? '',
    data: claim.data ?? {},
    causingPartLineItemId: claim.causingPartLineItemId ?? '',
    mainLabourLineItemId: claim.mainLabourLineItemId ?? '',
    approvedAmount: claim.approvedAmountNet ?? '',
    differenceBearer: claim.differenceBearer ?? '',
  }
}

/** What a status dialog sends along, as draft fields: kept in the form when the status change is refused. */
export function dialogDraft(
  values: Pick<
    UpdateWarrantyClaimPayload,
    'decisionDate' | 'decisionNote' | 'externalReference' | 'approvedAmountNet' | 'differenceBearer'
  >,
): Partial<WarrantyClaimDraft> {
  const { decisionDate, decisionNote, externalReference, approvedAmountNet, differenceBearer } = values
  const patch: Partial<WarrantyClaimDraft> = {}
  if (decisionDate !== undefined) patch.decisionDate = decisionDate ?? ''
  if (decisionNote !== undefined) patch.decisionNote = decisionNote ?? ''
  if (externalReference !== undefined) patch.externalReference = externalReference ?? ''
  if (approvedAmountNet !== undefined) patch.approvedAmount = approvedAmountNet?.toFixed(2) ?? ''
  if (differenceBearer !== undefined) patch.differenceBearer = differenceBearer ?? ''
  return patch
}

export type PromisedAmountIssue = 'unreadable' | 'missing' | 'zero' | 'above'

/** AUT-4229: why an amount cannot be the promised one, or null. The server applies the same bounds. */
export function promisedAmountIssue(
  amount: number | null | undefined,
  claimed: number | null,
  required: boolean,
): PromisedAmountIssue | null {
  if (amount === undefined) return 'unreadable'
  if (amount === null) return required ? 'missing' : null
  if (required && amount === 0) return 'zero'
  return claimed !== null && amount > claimed ? 'above' : null
}

/** The same for the editor's field: an approved claim keeps an amount once it has one. */
export function draftPromisedAmountIssue(
  claim: Pick<WarrantyClaim, 'status' | 'claimedAmountNet' | 'approvedAmountNet'>,
  text: string,
): PromisedAmountIssue | null {
  if (claim.status !== 'APPROVED' && claim.status !== 'SUBMITTED_EXTERNALLY') return null
  // An untouched field is never in the way: older claims may carry an amount above the claimed one.
  if (text === (claim.approvedAmountNet ?? '')) return null
  const parsed = parseClaimedAmount(text)
  const claimed = claim.claimedAmountNet == null ? null : Number(claim.claimedAmountNet)
  const required = claim.status === 'APPROVED' && claim.approvedAmountNet != null
  const issue = promisedAmountIssue(parsed.valid ? parsed.value : undefined, claimed, required)
  if (issue) return issue
  return claim.status === 'APPROVED' && parsed.value === 0 ? 'zero' : null
}

export type ParsedAmount = { valid: boolean; value: number | null }

/** Parses an amount typed as `1250`, `1250.5`, `1.250,50` or `1250,50`. Blank input means no amount. */
export function parseClaimedAmount(raw: string): ParsedAmount {
  const cleaned = raw.trim().replace(/\s/g, '')
  if (cleaned === '') return { valid: true, value: null }

  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return { valid: false, value: null }

  const value = Number(normalized)
  if (value > 1_000_000) return { valid: false, value: null }
  return { valid: true, value }
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const others = new Set(b)
  return a.every((id) => others.has(id))
}

/**
 * Lines that another open claim already covers, keyed by line id and labelled with that claim. The active claim
 * and closed claims do not count, so their lines stay available.
 */
export function linesClaimedElsewhere(
  claims: readonly WarrantyClaim[],
  activeClaimId: string | null,
): Map<string, string> {
  const claimed = new Map<string, string>()
  for (const claim of claims) {
    if (claim.id === activeClaimId || claim.status === 'CLOSED') continue
    for (const line of claim.lines) {
      claimed.set(line.workshopTaskLineItemId, `${warrantyClaimTypeLabel(claim.type)} claim`)
    }
  }
  return claimed
}

function sameData(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) => (a[key] ?? '') === (b[key] ?? ''))
}

/** The brand values of a draft that differ from the saved ones. */
function brandFieldPatch(saved: WarrantyClaimDraft, next: WarrantyClaimDraft): UpdateWarrantyClaimPayload {
  const payload: UpdateWarrantyClaimPayload = {}
  if (!sameData(next.data, saved.data)) {
    // A decimal still being typed ("12.") is sent as far as it is readable.
    payload.data = Object.fromEntries(
      Object.entries(next.data).map(([key, value]) => [key, value.replace(/[.]$/, '')]),
    )
  }
  if (next.causingPartLineItemId !== saved.causingPartLineItemId) {
    payload.causingPartLineItemId = next.causingPartLineItemId || null
  }
  if (next.mainLabourLineItemId !== saved.mainLabourLineItemId) {
    payload.mainLabourLineItemId = next.mainLabourLineItemId || null
  }
  return { ...payload, ...promisedAmountPatch(saved, next) }
}

/** AUT-4229: the promised amount and the bearer of a draft, as far as they differ from the saved ones. */
function promisedAmountPatch(saved: WarrantyClaimDraft, next: WarrantyClaimDraft): UpdateWarrantyClaimPayload {
  const payload: UpdateWarrantyClaimPayload = {}
  if (next.approvedAmount !== saved.approvedAmount) {
    const amount = parseClaimedAmount(next.approvedAmount)
    if (amount.valid) payload.approvedAmountNet = amount.value
  }
  // A new amount can bring the difference back, so the chosen bearer goes with it.
  const resend = payload.approvedAmountNet != null && next.differenceBearer !== ''
  if (resend || next.differenceBearer !== saved.differenceBearer) {
    payload.differenceBearer = next.differenceBearer || null
  }
  return payload
}

const DAY_FIELDS = ['decisionDate', 'submitByDate', 'followUpDate'] as const

/** The days of a draft that differ from the saved ones; an emptied field clears the day. */
function dayPatch(saved: WarrantyClaimDraft, next: WarrantyClaimDraft): UpdateWarrantyClaimPayload {
  return Object.fromEntries(
    DAY_FIELDS.filter((field) => next[field] !== saved[field]).map((field) => [field, next[field] || null]),
  )
}

/**
 * The autosave payload: only the fields that differ from the last saved draft. An amount that does
 * not parse is left out until it is fixed. Returns null when nothing needs saving.
 */
export function buildClaimPatch(
  saved: WarrantyClaimDraft,
  next: WarrantyClaimDraft,
): UpdateWarrantyClaimPayload | null {
  const payload = { ...brandFieldPatch(saved, next), ...dayPatch(saved, next) }

  if (next.type !== saved.type) payload.type = next.type
  if (next.complaint !== saved.complaint) payload.complaint = blankToNull(next.complaint)
  if (next.causeCorrection !== saved.causeCorrection) {
    payload.causeCorrection = blankToNull(next.causeCorrection)
  }
  if (next.claimedAmount !== saved.claimedAmount) {
    const amount = parseClaimedAmount(next.claimedAmount)
    if (amount.valid) payload.claimedAmountNet = amount.value
  }
  if (!sameIds(next.lineItemIds, saved.lineItemIds)) payload.lineItemIds = next.lineItemIds
  if (next.externalReference !== saved.externalReference) {
    payload.externalReference = blankToNull(next.externalReference)
  }
  if (next.decisionNote !== saved.decisionNote) payload.decisionNote = blankToNull(next.decisionNote)

  return Object.keys(payload).length > 0 ? payload : null
}

/** Euro amount to whole cents, for a value the API sent with two decimals. */
export function toCents(value: string | number): number {
  return Math.round(Number(value) * 100)
}

/**
 * One row of the line picker. Lines already on the claim show the snapshot the API stored for them.
 * Lines that are not on the claim show the current order values. Cancelled lines appear only when
 * they are on the claim, so they can be removed.
 */
export type ClaimLineRow = {
  id: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  taskTitle: string
  quantity: number
  unitPrice: number
  netCents: number
  attached: boolean
  cancelledOnOrder: boolean
}

export function buildClaimLineRows(
  tasks: readonly WorkshopTask[] | undefined,
  attachedLines: readonly WarrantyClaimLine[],
): ClaimLineRow[] {
  const attachedById = new Map(attachedLines.map((line) => [line.workshopTaskLineItemId, line]))
  const rows: ClaimLineRow[] = []
  const listed = new Set<string>()

  for (const task of tasks ?? []) {
    for (const item of task.lineItems ?? []) {
      const attached = attachedById.get(item.id)
      const cancelledOnOrder = item.partExecutionStatus === 'CANCELLED'
      if (!attached && cancelledOnOrder) continue
      listed.add(item.id)

      if (attached) {
        rows.push({
          id: item.id,
          type: attached.lineType,
          itemNo: attached.itemNo,
          description: attached.description,
          taskTitle: task.title,
          quantity: Number(attached.quantity),
          unitPrice: Number(attached.unitPrice),
          netCents: toCents(attached.netAmount),
          attached: true,
          cancelledOnOrder,
        })
      } else {
        rows.push({
          id: item.id,
          type: item.type,
          itemNo: item.itemNo,
          description: item.description,
          taskTitle: task.title,
          quantity: item.qty,
          unitPrice: item.unitPrice,
          netCents: roundCents(taskLineNet(item)),
          attached: false,
          cancelledOnOrder: false,
        })
      }
    }
  }

  // A claim line whose order line is no longer listed stays visible, so it can still be removed.
  for (const line of attachedLines) {
    if (listed.has(line.workshopTaskLineItemId)) continue
    rows.push({
      id: line.workshopTaskLineItemId,
      type: line.lineType,
      itemNo: line.itemNo,
      description: line.description,
      taskTitle: '',
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      netCents: toCents(line.netAmount),
      attached: true,
      cancelledOnOrder: false,
    })
  }

  return rows
}

/** Sum of the selected rows in cents. This is what the API stores, so the total shown matches it. */
export function selectedNetCents(rows: readonly ClaimLineRow[], selectedIds: readonly string[]): number {
  const selected = new Set(selectedIds)
  return rows.filter((row) => selected.has(row.id)).reduce((sum, row) => sum + row.netCents, 0)
}

/** Client-side hint for the submit button. The API applies the same rule and is authoritative. */
export function canSubmitClaim(draft: WarrantyClaimDraft): boolean {
  return missingSubmitRequirements(draft).length === 0
}

export type SubmitRequirement = 'complaint' | 'amount' | 'line'

/** What the draft still lacks before it can be marked as submitted, in the order of the form. */
export function missingSubmitRequirements(draft: WarrantyClaimDraft): SubmitRequirement[] {
  const amount = parseClaimedAmount(draft.claimedAmount)
  const missing: SubmitRequirement[] = []
  if (draft.complaint.trim() === '') missing.push('complaint')
  if (!amount.valid || amount.value === null || amount.value <= 0) missing.push('amount')
  if (draft.lineItemIds.length === 0) missing.push('line')
  return missing
}

/** Euro amount in German notation, for example `1.250,00 €`. Missing values show a dash. */
export function formatEur(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '–'
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return '–'
  return formatCurrency(numeric)
}

/** File name the API uses for the claim PDF, so a client download matches a direct one. */
export function warrantyClaimPdfFileName(claim: Pick<WarrantyClaim, 'id' | 'type'>, orderNumber: string): string {
  const orderSlug = orderNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'order'
  return `${TYPE_FILE_SLUGS[claim.type]}-${orderSlug}-${claim.id.slice(0, 8)}.pdf`
}
