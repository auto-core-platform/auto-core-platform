import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type LegalEntityBankAccount = components['schemas']['LegalEntityBankAccountDto']

const bankAccountKeys = {
  list: (legalEntityId: string) => ['legal-entity-bank-accounts', legalEntityId] as const,
}

/** Additional receiving accounts of a legal entity (the main account is its IBAN field). */
export function useLegalEntityBankAccounts(legalEntityId: string) {
  return useQuery<LegalEntityBankAccount[]>({
    queryKey: bankAccountKeys.list(legalEntityId),
    queryFn: () =>
      fetchJsonWithAuth(
        `/api/legal-entities/${legalEntityId}/bank-accounts`,
        'Failed to load bank accounts',
      ),
  })
}

export function useAddLegalEntityBankAccount(legalEntityId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['legal-entity-bank-accounts', 'add'],
    mutationFn: (payload: { iban: string; label?: string }) =>
      fetchJsonWithAuth<LegalEntityBankAccount>(
        `/api/legal-entities/${legalEntityId}/bank-accounts`,
        'Failed to add bank account',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bankAccountKeys.list(legalEntityId) }),
  })
}

export function useRemoveLegalEntityBankAccount(legalEntityId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['legal-entity-bank-accounts', 'remove'],
    mutationFn: (accountId: string) =>
      fetchJsonWithAuth<void>(
        `/api/legal-entities/${legalEntityId}/bank-accounts/${accountId}`,
        'Failed to remove bank account',
        { method: 'DELETE' },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bankAccountKeys.list(legalEntityId) }),
  })
}
