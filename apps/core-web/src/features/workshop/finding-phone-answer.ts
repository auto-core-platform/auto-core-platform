import type { ApproveFindingByPhoneBody, FindingPhoneLines } from '@/api/workshop-finding-phone'
import type { WorkshopTask } from '@/api/types'
import {
  normalizeGrossAmount,
  type AdvisorChannel,
} from '@/features/workshop/workshop-estimate-decision'
import { buildAdoptPayload, missingFindingLines, parseFindingLines } from '@/lib/mechanic-finding-lines'

export type PhoneAnswer = 'YES' | 'NO' | 'NOT_REACHED'

export type PhoneAnswerValues = {
  answer: PhoneAnswer | ''
  name: string
  /** `datetime-local` value the advisor changed; empty means now. */
  decidedAt: string
  channel: AdvisorChannel
  amount: string
  note: string
  approvalNumber: string
  resumeTask: boolean
}

/** Why the dialog cannot be saved yet (workshop, `phoneAnswer.blocked.*`). */
export type PhoneAnswerBlocker = 'answer' | 'name' | 'amount' | 'approvalNumber' | 'preview'

export function phoneAnswerBlocker(
  values: PhoneAnswerValues,
  preview: { new_total_gross: string; approval_number_required: boolean } | undefined,
): PhoneAnswerBlocker | null {
  if (values.answer === '') return 'answer'
  if (values.answer === 'NOT_REACHED') return null
  if (values.name.trim().length < 2) return 'name'
  if (values.answer === 'NO') return null
  if (!preview) return 'preview'
  const amount = normalizeGrossAmount(values.amount)
  if (amount === null || Number(amount) < Number(preview.new_total_gross)) return 'amount'
  if (preview.approval_number_required && values.approvalNumber.trim() === '') return 'approvalNumber'
  return null
}

/** The finding's lines as the task will have them; nothing when the task has them already. */
export function phoneAnswerLines(task: WorkshopTask | undefined, proposed: unknown): FindingPhoneLines {
  const missing = task ? missingFindingLines(task, parseFindingLines(proposed)) : []
  if (!task || missing.length === 0) return {}
  // The line save accepts the same payload; the generated type is narrower about nulls.
  const items = buildAdoptPayload(task, missing) as FindingPhoneLines['line_items']
  return { line_items: items, line_items_version: task.lineItemsVersion }
}

export function phoneApprovalBody(
  values: PhoneAnswerValues,
  lines: FindingPhoneLines,
  expectedTotal: string,
): ApproveFindingByPhoneBody {
  const note = values.note.trim()
  const approvalNumber = values.approvalNumber.trim()
  return {
    ...lines,
    expected_total_gross: expectedTotal,
    amount_gross: normalizeGrossAmount(values.amount) ?? expectedTotal,
    customer_name: values.name.trim(),
    channel: values.channel,
    resume_task: values.resumeTask,
    ...(values.decidedAt !== '' ? { decided_at: new Date(values.decidedAt).toISOString() } : {}),
    ...(note !== '' ? { note } : {}),
    ...(approvalNumber !== '' ? { approval_number: approvalNumber } : {}),
  }
}

/** Server limit of a rejection reason and of a task text. */
export const PHONE_ANSWER_TEXT_MAX = 500

export const clipText = (text: string) => text.slice(0, PHONE_ANSWER_TEXT_MAX)
