import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CreateWorkshopOrderPayload } from '@/api/types'
import type { ScheduledOrderDecision } from './scheduled-order-choice'

type Draft = { text: string; base: string; vehicleId: string }

function joinTexts(base: string, addition: string): string {
  const own = addition.trimStart()
  if (!base || !own) return base || own
  return `${base}\n${own}`
}

/**
 * The field value of an edited draft whose appointment text is no longer the one it was typed on (other choice, other
 * vehicle, or a colleague's change): what the advisor added moves over; a rewritten text is kept for the same vehicle.
 */
function draftValue(draft: Draft, base: string, vehicleId: string): string {
  if (draft.base === base && draft.vehicleId === vehicleId) return draft.text
  if (draft.text.startsWith(draft.base)) return joinTexts(base, draft.text.slice(draft.base.length))
  return draft.vehicleId === vehicleId ? joinTexts(base, draft.text) : base
}

/** What the create sends for one field: nothing while the appointment text is unchanged. */
function sentText(value: string, base: string): string | undefined {
  if (value === base) return undefined
  if (value.trim()) return value.trim()
  return base ? '' : undefined
}

/** A text field prefilled with the appointment's text; `fallback` fills it when there is none. */
function useOrderText(base: string, vehicleId: string, fallback = '') {
  const [draft, setDraft] = useState<Draft | null>(null)
  const value = draft ? draftValue(draft, base, vehicleId) : base || fallback
  return {
    value,
    change: (text: string) => setDraft({ text, base, vehicleId }),
    reset: () => setDraft(null),
    changed: draft !== null && value !== (base || fallback),
    sent: sentText(value, base),
  }
}

/**
 * AUT-3906: "Beschreibung des Problems" and "Nur intern sichtbar" of the intake dialog, prefilled from the appointment
 * that is taken over. Every sent text names the text it was based on, so the server refuses to overwrite a newer one.
 */
export function useIntakeOrderTexts(
  decision: Pick<ScheduledOrderDecision, 'takesOver' | 'order'>,
  vehicleId: string,
  entry: { pickerlMode: boolean; initialVehicleId?: string },
) {
  const { t } = useTranslation('workshop')
  const takenOver = decision.takesOver ? decision.order : null
  // The §57a intake opened for a vehicle starts with its own description when no appointment brings one.
  const issueFallback = entry.pickerlMode && entry.initialVehicleId ? t('orderIntake.pickerlNotesDefault') : ''
  const issueBase = takenOver?.reported_issue ?? ''
  const noteBase = takenOver?.notes ?? ''
  const issue = useOrderText(issueBase, vehicleId, issueFallback)
  const note = useOrderText(noteBase, vehicleId)
  const payload: Pick<CreateWorkshopOrderPayload, 'reportedIssue' | 'notes' | 'expectedReportedIssue' | 'expectedNotes'> = {
    reportedIssue: issue.sent,
    notes: note.sent,
    ...(issue.sent !== undefined && { expectedReportedIssue: issueBase }),
    ...(note.sent !== undefined && { expectedNotes: noteBase }),
  }
  return {
    issue,
    note,
    payload,
    changed: issue.changed || note.changed,
    reset: () => {
      issue.reset()
      note.reset()
    },
  }
}
