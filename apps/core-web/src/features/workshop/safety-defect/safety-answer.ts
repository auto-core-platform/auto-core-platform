import type { components } from '@/api/generated/openapi'

export type SafetyDefectAnswer = components['schemas']['SafetyDefectAnswerDto']
export type SafetyDefect = components['schemas']['WorkshopSafetyDefectDto']

export const SAFETY_DEFECT_ANSWER_REQUIRED_CODE = 'WORKSHOP_SAFETY_DEFECT_ANSWER_REQUIRED'

/** What the office has filled in; `informed` stays null until Ja or Nein is chosen. */
export type SafetyAnswerDraft = { informed: boolean | null; name: string }

export const EMPTY_SAFETY_ANSWER: SafetyAnswerDraft = { informed: null, name: '' }

/** Why the draft cannot be sent yet: no Ja/Nein, or Ja without a name. */
export function safetyAnswerGap(draft: SafetyAnswerDraft): 'choice' | 'name' | null {
  if (draft.informed === null) return 'choice'
  return draft.informed && draft.name.trim() === '' ? 'name' : null
}

export function toSafetyAnswer(draft: SafetyAnswerDraft): SafetyDefectAnswer | undefined {
  if (safetyAnswerGap(draft) !== null) return undefined
  return draft.informed ? { customerInformed: true, informedName: draft.name.trim() } : { customerInformed: false }
}
