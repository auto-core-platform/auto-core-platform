import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { createElement, type ReactNode } from 'react'

import { createCustomerBillToAction } from '../bill-to-actions'
import { createCustomerGdprActions } from '../customer-gdpr-actions'
import { createCustomerNoteActions } from '../customer-note-actions'
import { createCustomerPrivacyActions } from '../customer-privacy-actions'
import { createCustomerRowActions } from '../customer-row-actions'
import { createCustomerPageActions, useLiftCustomerLegacyRestrictionAction } from '../customer-vehicle-page-actions'

const t = ((key: string) => key) as TFunction<'customers'>

function noteActions() {
  const note = { id: 'note1', pinned: false } as Parameters<ReturnType<typeof createCustomerNoteActions>['pin']>[0]
  const notes = createCustomerNoteActions(t, 'customer1')
  return [notes.create, notes.edit(note), notes.pin(note), notes.remove]
}

function liftLegacyRestrictionAction() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { result } = renderHook(() => useLiftCustomerLegacyRestrictionAction(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  })
  return result.current
}

export const registeredCustomersActions = () => [
  createCustomerBillToAction(t),
  ...createCustomerGdprActions(t),
  ...noteActions(),
  ...Object.values(createCustomerPageActions(t)),
  ...createCustomerPrivacyActions(t),
  ...createCustomerRowActions(t),
  liftLegacyRestrictionAction(),
]
