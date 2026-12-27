import type { DunningSettings, DunningSettingsInput } from '@/api/dunning'
import { amountToText, readAmount } from '@/lib/amount-input'

type Level = DunningSettings['levels'][number]

export type LevelDraft = {
  level: number
  daysAfterDue: string
  deadlineDays: string
  minAmount: string
  fee: string
  postage: string
  agbConfirmed: boolean
  textDe: string
  textEn: string
}

export function toDraft(level: Level): LevelDraft {
  return {
    level: level.level,
    daysAfterDue: String(level.days_after_due),
    deadlineDays: String(level.payment_deadline_days),
    minAmount: amountToText(level.min_amount),
    fee: amountToText(level.fee_amount_private ?? 0),
    postage: level.postage_amount_private ? amountToText(level.postage_amount_private) : '',
    agbConfirmed: level.consumer_fee_agb_confirmed,
    textDe: level.text_de,
    textEn: level.text_en,
  }
}

function wholeDays(text: string): number | undefined {
  return /^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : undefined
}

/** The reminder (level 0) is always free, and a consumer fee needs the confirmed agreement. */
function consumerCharges(draft: LevelDraft) {
  const confirmed = draft.level > 0 && draft.agbConfirmed
  const fee = confirmed ? readAmount(draft.fee) : 0
  const postage = readAmount(draft.postage)
  if (fee === undefined || postage === undefined) return undefined
  return { fee_amount_private: fee ?? 0, postage_amount_private: postage, consumer_fee_agb_confirmed: confirmed }
}

function levelInput(draft: LevelDraft): DunningSettingsInput['levels'][number] | undefined {
  const days = wholeDays(draft.daysAfterDue)
  const deadline = wholeDays(draft.deadlineDays)
  const minAmount = readAmount(draft.minAmount)
  const charges = consumerCharges(draft)
  if (days === undefined || deadline === undefined || minAmount === undefined || !charges) return undefined
  return {
    level: draft.level,
    days_after_due: days,
    payment_deadline_days: deadline,
    min_amount: minAmount ?? 0,
    ...charges,
    fee_amount_company: null,
    text_de: draft.textDe,
    text_en: draft.textEn,
  }
}

/** The request body, or `null` while a field cannot be read. */
export function toSettingsInput(drafts: readonly LevelDraft[], b2bFlatFee: boolean): DunningSettingsInput | null {
  const levels = drafts.map(levelInput)
  if (levels.some((level) => level === undefined)) return null
  return { b2b_flat_fee_enabled: b2bFlatFee, levels: levels as DunningSettingsInput['levels'] }
}

export type LevelProblem = { key: 'daysOrder' | 'daysMax' | 'deadlineRange'; level: number }

/** The rules the server enforces on readable input, so the form can name the field before saving. */
export function levelProblem({ levels }: DunningSettingsInput): LevelProblem | null {
  for (const [index, entry] of levels.entries()) {
    const { level, days_after_due: days, payment_deadline_days: deadline } = entry
    if (days > 365) return { key: 'daysMax', level }
    if (index > 0 && days <= levels[index - 1].days_after_due) return { key: 'daysOrder', level }
    if (deadline < 1 || deadline > 90) return { key: 'deadlineRange', level }
  }
  return null
}
