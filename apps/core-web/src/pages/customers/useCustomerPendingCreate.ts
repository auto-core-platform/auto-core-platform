import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useCreateCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import { describePendingCreateError, useListPendingCreate } from '@/features/interaction/use-list-pending-create'
import type { PendingCreateRow } from '@/features/interaction/use-list-pending-create'
import { getErrorMessage } from '@/lib/error-utils'
import { toastSuccessWithOpen } from '@/lib/toast-actions'
import { parseEmailTakenCustomer } from './customer-email-taken'

/** Presentation-only placeholder: the entered descriptive values, no actions. */
function buildPendingCustomer(localId: string, payload: Partial<Customer>): Customer {
  return { ...payload, id: localId } as Customer
}

const PENDING_ROW_KEYS = ['id', '__dataTablePending', 'pendingFailure', 'pendingError'] as const

/** The entries of a refused create, without the placeholder's own bookkeeping. */
function entriesOf(row: PendingCreateRow<Customer>): Partial<Customer> {
  const entries: Partial<Customer> = { ...row }
  for (const key of PENDING_ROW_KEYS) delete (entries as Record<string, unknown>)[key]
  return entries
}

/** The customer list's create: a pending row until the server answers (ADR-0036 R1, creates stay server-confirmed). */
export function useCustomerPendingCreate(serverRows: Customer[], dataUpdatedAt: number) {
  const { t } = useTranslation('customers')
  const navigate = useNavigate()
  const createCustomer = useCreateCustomer()
  const [draft, setDraft] = useState<Partial<Customer> | null>(null)
  const pending = useListPendingCreate<Partial<Customer>, Customer>({
    create: createCustomer.mutateAsync,
    buildRow: buildPendingCustomer,
    serverRows,
    dataUpdatedAt,
    describeError: (error) =>
      parseEmailTakenCustomer(error)
        ? getErrorMessage(error, t('dialog.saveFailed'))
        : describePendingCreateError(error, { unconfirmed: t('dialog.createUnconfirmed'), failed: t('dialog.saveFailed') }),
    onCreated: (created) => toastSuccessWithOpen(t('dialog.created'), () => navigate(`/customers/${created.id}`)),
  })
  const { dismiss } = pending
  /** Reopens the create dialog with everything the refused create held and removes the failed row. */
  const editFailed = useCallback(
    (row: PendingCreateRow<Customer>) => {
      setDraft(entriesOf(row))
      dismiss(row.id)
    },
    [dismiss],
  )
  const closeDraft = useCallback(() => setDraft(null), [])
  return { ...pending, draft, editFailed, closeDraft }
}
