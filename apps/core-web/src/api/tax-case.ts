import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { saveInvoiceDraftInOrder } from './invoice-draft-version'
import type { components } from './generated/openapi'
import { invoiceKeys } from './sales'
import type { Invoice } from './types'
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
  const put = async (input: SetTaxCase) =>
    readView(
      await fetchWithAuth(taxCaseUrl(target), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    )
  return useMutation({
    mutationKey: ['tax-case', 'set'],
    // Saving moves the invoice draft's version, so it takes its turn in the draft's save queue.
    mutationFn: async (input: SetTaxCase) => {
      if (target.kind !== 'invoice') return put(input)
      const saved = await saveInvoiceDraftInOrder(target.id, undefined, async (expectedUpdatedAt) => {
        const view = await put({ ...input, expectedUpdatedAt })
        return { view, updatedAt: view.draftUpdatedAt ?? undefined }
      })
      return saved.view
    },
    onSuccess: (view) => {
      // A second quick change must build on this one, not on the view from before it.
      queryClient.setQueriesData<TaxCaseView>({ queryKey: taxCaseKeys.target(target) }, view)
      const { draftUpdatedAt } = view
      if (target.kind === 'invoice' && draftUpdatedAt) {
        queryClient.setQueryData(taxCaseKeys.view(target, draftUpdatedAt), view)
        queryClient.setQueryData<Invoice>(invoiceKeys.detail(target.id), (invoice) =>
          invoice ? { ...invoice, updatedAt: draftUpdatedAt, tax_case: view.taxCase } : invoice,
        )
      }
      void queryClient.invalidateQueries({ queryKey: taxCaseKeys.target(target) })
      // The vehicle sale page shows net and VAT of the chosen case.
      if (target.kind === 'vehicleSale') void queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
    },
  })
}
