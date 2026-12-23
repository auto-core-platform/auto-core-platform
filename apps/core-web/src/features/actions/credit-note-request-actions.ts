import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import type { CreditNoteRequest } from '@/api/credit-note-requests'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

type RequestDecisionContext = {
  onConvert: (request: CreditNoteRequest) => void
  onReject: (request: CreditNoteRequest) => void
}

/** Accounting's decisions on an open credit note request (AUT-2952); mirrors `credit_note.create`. */
export function createCreditNoteRequestActions(t: TFunction<'finance'>) {
  const convert: EntityActionDefinition<CreditNoteRequest, RequestDecisionContext> = {
    id: ENTITY_ACTION_IDS.creditNoteRequestConvert,
    kind: 'run',
    label: t('creditNotes.requests.convert'),
    isAllowed: (access) => can(access, 'credit_note.create'),
    isEnabled: (request) => request.status === 'OPEN',
    run: (request, { onConvert }) => onConvert(request),
  }
  const reject: EntityActionDefinition<CreditNoteRequest, RequestDecisionContext> = {
    id: ENTITY_ACTION_IDS.creditNoteRequestReject,
    kind: 'dialog',
    label: t('creditNotes.requests.reject'),
    isAllowed: (access) => can(access, 'credit_note.create'),
    isEnabled: (request) => request.status === 'OPEN',
    run: (request, { onReject }) => onReject(request),
  }
  return { convert, reject }
}
