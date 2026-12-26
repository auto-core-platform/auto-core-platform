import type { WarrantyBrandConfig, WarrantyFieldKey } from '@/api/warranty-brands'

export type DraftField = { key: WarrantyFieldKey; required: boolean; maxLength: string; codes: string }

export const AMOUNT_KEYS = ['parts', 'labour', 'external'] as const
export type AmountKey = (typeof AMOUNT_KEYS)[number]

export const ANSWER_KEYS = [
  'numberColumn',
  'statusColumn',
  'approvedValues',
  'rejectedValues',
  'amountColumn',
  'reasonColumn',
] as const
export type AnswerKey = (typeof ANSWER_KEYS)[number]

export type WarrantySettingDraft = {
  dealerNumber: string
  /** AUT-4656: one warranty invoice per claim instead of one per payer. */
  invoicePerClaim: boolean
  /** The chosen fields, in the order of the portal. */
  fields: DraftField[]
  shares: Record<AmountKey, string>
  maxAmounts: Record<AmountKey, string>
  answer: Record<AnswerKey, string>
}

const text = (value: unknown) => (value === undefined || value === null ? '' : String(value))

const list = (value: string) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)

const amounts = (source: Partial<Record<AmountKey, number>>) =>
  Object.fromEntries(AMOUNT_KEYS.map((key) => [key, text(source[key])])) as Record<AmountKey, string>

function answerDraft(answer: WarrantyBrandConfig['answer']): Record<AnswerKey, string> {
  const texts = { numberColumn: '', statusColumn: '', amountColumn: '', reasonColumn: '', ...answer }
  return {
    ...texts,
    approvedValues: (answer?.approvedValues ?? []).join(', '),
    rejectedValues: (answer?.rejectedValues ?? []).join(', '),
  }
}

export function draftFromConfig(config?: WarrantyBrandConfig): WarrantySettingDraft {
  return {
    dealerNumber: config?.dealerNumber ?? '',
    invoicePerClaim: config?.invoicePerClaim === true,
    fields: (config?.fields ?? []).map((field) => ({
      key: field.key,
      required: field.required,
      maxLength: text(field.maxLength),
      codes: (field.codes ?? []).join(', '),
    })),
    shares: amounts(config?.shares ?? {}),
    maxAmounts: amounts(config?.maxAmounts ?? {}),
    answer: answerDraft(config?.answer),
  }
}

function numbers(source: Record<AmountKey, string>, max: number) {
  const result: Partial<Record<AmountKey, number>> = {}
  for (const key of AMOUNT_KEYS) {
    const raw = source[key].trim().replace(',', '.')
    if (!raw) continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || value > max) return null
    result[key] = Math.round(value * 100) / 100
  }
  return result
}

/** The answer file assignment: none when left empty, null when only partly filled. */
function answerConfig(answer: Record<AnswerKey, string>): WarrantyBrandConfig['answer'] | null {
  if (Object.values(answer).every((value) => !value.trim())) return undefined
  const approvedValues = list(answer.approvedValues)
  const rejectedValues = list(answer.rejectedValues)
  const complete = answer.numberColumn.trim() && answer.statusColumn.trim()
  if (!complete || approvedValues.length === 0 || rejectedValues.length === 0) return null
  return {
    numberColumn: answer.numberColumn.trim(),
    statusColumn: answer.statusColumn.trim(),
    approvedValues,
    rejectedValues,
    amountColumn: answer.amountColumn.trim() || undefined,
    reasonColumn: answer.reasonColumn.trim() || undefined,
  }
}

export type SettingProblem = 'fields' | 'amounts' | 'answer'

/** The setting to save, or what keeps it from being saved. */
export function configFromDraft(
  draft: WarrantySettingDraft,
): { config: WarrantyBrandConfig } | { problem: SettingProblem } {
  if (draft.fields.length === 0) return { problem: 'fields' }
  const shares = numbers(draft.shares, 100)
  const maxAmounts = numbers(draft.maxAmounts, 1_000_000)
  if (!shares || !maxAmounts) return { problem: 'amounts' }
  const answer = answerConfig(draft.answer)
  if (answer === null) return { problem: 'answer' }
  return {
    config: {
      dealerNumber: draft.dealerNumber.trim() || undefined,
      invoicePerClaim: draft.invoicePerClaim || undefined,
      fields: draft.fields.map((field) => {
        const maxLength = Number.parseInt(field.maxLength, 10)
        const codes = list(field.codes)
        return {
          key: field.key,
          required: field.required,
          maxLength: maxLength > 0 ? Math.min(maxLength, 2000) : undefined,
          codes: codes.length ? codes : undefined,
        }
      }),
      shares,
      maxAmounts,
      answer,
    },
  }
}

export function moveField(fields: DraftField[], index: number, by: -1 | 1): DraftField[] {
  const target = index + by
  if (target < 0 || target >= fields.length) return fields
  const next = [...fields]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
