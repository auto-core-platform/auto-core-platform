import type { CreateWarrantyApprovalPayload, WarrantyApproval, WarrantyClaimType, WorkshopTask } from '@/api/types'
import { taskLineNet } from '@/components/workshop/task-line-item-edits'
import { readAmount } from '@/lib/amount-input'

export type ApprovalLineOption = {
  id: string
  label: string
  netAmount: number
}

/** The labor and part lines a request can plan; cancelled part lines are no work. */
export function approvalLineOptions(tasks: readonly WorkshopTask[]): ApprovalLineOption[] {
  return tasks.flatMap((task) =>
    (task.lineItems ?? [])
      .filter((line) => line.partExecutionStatus !== 'CANCELLED')
      .map((line) => ({
        id: line.id,
        label: `${line.itemNo} · ${line.description}`,
        netAmount: taskLineNet(line),
      })),
  )
}

export type AskDraft = {
  type: WarrantyClaimType
  reason: string
  lineItemIds: string[]
  amount: string
  askedOn: string
}

/** Why the request cannot be saved yet: a key below `warranty.approval.ask`, or `null`. */
export function askGap(draft: AskDraft): 'needReason' | 'needLines' | 'badAmount' | null {
  if (draft.reason.trim() === '') return 'needReason'
  if (draft.lineItemIds.length === 0) return 'needLines'
  return readAmount(draft.amount) === undefined ? 'badAmount' : null
}

export function askPayload(draft: AskDraft, previous: WarrantyApproval | null): CreateWarrantyApprovalPayload {
  const planned = readAmount(draft.amount) ?? null
  return {
    type: draft.type,
    reason: draft.reason.trim(),
    lineItemIds: draft.lineItemIds,
    ...(planned === null ? {} : { plannedAmountNet: planned }),
    ...(draft.askedOn ? { askedOn: draft.askedOn } : {}),
    ...(previous ? { previousRequestId: previous.id } : {}),
  }
}

export type AnswerStatus = 'APPROVED' | 'APPROVED_IN_PART' | 'REFUSED'

export type AnswerDraft = {
  status: AnswerStatus
  approvalNumber: string
  validUntil: string
  partsSharePct: string
  laborSharePct: string
  maxAmount: string
}

export function answerDraftOf(approval: WarrantyApproval): AnswerDraft {
  return {
    status: approval.status === 'ASKED' ? 'APPROVED' : approval.status,
    approvalNumber: approval.approvalNumber ?? '',
    validUntil: approval.validUntil ?? '',
    partsSharePct: approval.partsSharePct === null ? '' : String(Number(approval.partsSharePct)),
    laborSharePct: approval.laborSharePct === null ? '' : String(Number(approval.laborSharePct)),
    maxAmount: approval.maxAmountNet ?? '',
  }
}

/** A share typed as `70` or `12,5`; `null` when it is no number from 0 to 100. */
export function parseSharePct(raw: string): number | null {
  const text = raw.trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null
  const value = Number(text)
  return value <= 100 ? value : null
}

/** Why the answer cannot be saved yet: a key below `warranty.approval.answer`, or `null`. */
export function answerGap(draft: AnswerDraft): 'needNumber' | 'needValidUntil' | 'needShares' | 'badMaximum' | null {
  if (draft.status === 'REFUSED') return null
  if (draft.approvalNumber.trim() === '') return 'needNumber'
  if (draft.validUntil === '') return 'needValidUntil'
  if (parseSharePct(draft.partsSharePct) === null || parseSharePct(draft.laborSharePct) === null) return 'needShares'
  const max = readAmount(draft.maxAmount)
  return max === undefined || (max !== null && max <= 0) ? 'badMaximum' : null
}

export function answerPayload(draft: AnswerDraft) {
  const approvalNumber = draft.approvalNumber.trim() || null
  if (draft.status === 'REFUSED') return { status: draft.status, approvalNumber }
  return {
    status: draft.status,
    approvalNumber,
    validUntil: draft.validUntil,
    partsSharePct: parseSharePct(draft.partsSharePct),
    laborSharePct: parseSharePct(draft.laborSharePct),
    maxAmountNet: readAmount(draft.maxAmount) ?? null,
  }
}
