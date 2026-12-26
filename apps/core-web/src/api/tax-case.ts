import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehicleStockKeys } from './vehicle-stock'

export type TaxCaseView = components['schemas']['InvoiceTaxCaseViewDto']
export type TaxCase = TaxCaseView['taxCase']
export type SetTaxCase = components['schemas']['SetInvoiceTaxCaseDto']

/** A sales or workshop invoice draft, or a vehicle sale draft. */
export type TaxCaseTarget = { kind: 'invoice' | 'vehicleSale'; id: string }

const taxCaseUrl = ({ kind, id }: TaxCaseTarget) =>
  `/api/${kind === 'invoice' ? 'invoices' : 'vehicle-sales'}/${id}/tax-case`

export const taxCaseKeys = {
  target: ({ kind, id }: TaxCaseTarget) => ['tax-case', kind, id] as const,
  view: (target: TaxCaseTarget, version: string) => [...taxCaseKeys.target(target), version] as const,
}

async function readView(response: Response): Promise<TaxCaseView> {
  if (!response.ok) await throwHttpError(response, i18n.t('sales:taxCase.failed'))
  return (await response.json()) as TaxCaseView
}

/** `version` changes with the draft (customer, lines), so the options are read again. */
export function useTaxCase(target: TaxCaseTarget, version?: string, enabled = true) {
  return useQuery({
    queryKey: taxCaseKeys.view(target, version ?? ''),
    queryFn: async () => readView(await fetchWithAuth(taxCaseUrl(target))),
    enabled: enabled && Boolean(target.id),
    placeholderData: (previous) => previous,
  })
}

export function useSetTaxCase(target: TaxCaseTarget) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['tax-case', 'set'],
    mutationFn: async (input: SetTaxCase) =>
      readView(
        await fetchWithAuth(taxCaseUrl(target), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: taxCaseKeys.target(target) })
      // The vehicle sale page shows net and VAT of the chosen case.
      if (target.kind === 'vehicleSale') void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}
