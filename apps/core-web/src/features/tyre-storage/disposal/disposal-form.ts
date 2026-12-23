import type { DisposeTyreSetBody } from '@/api/tyre-disposal'
import { isAfterDateInput } from '@/lib/date-utils'
import { isValidTime } from '@/components/ui/time-field'

export const DOCUMENT_ACCEPT = 'application/pdf,image/jpeg,image/png'
/** Same limit as the API. */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024

export type ConsentType = DisposeTyreSetBody['consentType']

export type DisposeForm = {
  reason: string
  consentType: ConsentType | ''
  consentDate: string
  file: File | null
  personName: string
  consentTime: string
  staffName: string
}

export type DisposeBlockedReason =
  | 'reason'
  | 'type'
  | 'date'
  | 'dateFuture'
  | 'document'
  | 'documentTooLarge'
  | 'person'
  | 'time'
  | 'staff'

function writtenBlocked(form: DisposeForm): DisposeBlockedReason | null {
  if (!form.file) return 'document'
  return form.file.size > DOCUMENT_MAX_BYTES ? 'documentTooLarge' : null
}

function verbalBlocked(form: DisposeForm): DisposeBlockedReason | null {
  if (!form.personName.trim()) return 'person'
  if (!isValidTime(form.consentTime)) return 'time'
  return form.staffName.trim() ? null : 'staff'
}

/** The first thing still missing, in the order of the fields; `null` when the form can be sent. */
export function disposeBlockedReason(form: DisposeForm, today: string): DisposeBlockedReason | null {
  if (!form.reason.trim()) return 'reason'
  if (!form.consentType) return 'type'
  if (!form.consentDate) return 'date'
  if (isAfterDateInput(form.consentDate, today)) return 'dateFuture'
  return form.consentType === 'WRITTEN' ? writtenBlocked(form) : verbalBlocked(form)
}

export function buildDisposeBody(form: DisposeForm & { consentType: ConsentType }, documentId?: string): DisposeTyreSetBody {
  const common = { reason: form.reason.trim(), consentType: form.consentType, consentDate: form.consentDate }
  if (form.consentType === 'WRITTEN') return { ...common, documentId }
  return {
    ...common,
    personName: form.personName.trim(),
    consentTime: form.consentTime,
    staffName: form.staffName.trim(),
  }
}
