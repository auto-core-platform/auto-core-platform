import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import { PageCard } from '@/components/page/PageCard'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { warrantyClaimTypeLabel } from '@/features/workshop/warranty-claims/warranty-claim-form'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'

type InvoiceClaim = NonNullable<Invoice['warranty_claims']>[number]

/** AUT-4228: the claims of the invoice with the manufacturer's reference and the lines of each. */
export function InvoiceWarrantyClaimsCard({ invoice }: { invoice: Invoice }) {
  if (!invoice.warranty_claims?.length) return null
  // The claim types are workshop texts, which the invoice route does not load by itself.
  return (
    <LazyNamespaceContentGate namespaces={['workshop']}>
      <ClaimsCard invoice={invoice} />
    </LazyNamespaceContentGate>
  )
}

function ClaimsCard({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation('sales')
  const mayOpen = can(useAccess(), 'warranty_claim.read')
  const claims = invoice.warranty_claims ?? []

  const label = (claim: InvoiceClaim) =>
    `${warrantyClaimTypeLabel(claim.type)} · ${claim.external_reference ?? t('invoices.detail.warrantyClaims.noReference')}`
  const path = (claim: InvoiceClaim) =>
    `/workshop/orders/${invoice.workshop_order_id}/garantie-kulanz?${WARRANTY_CLAIM_SEARCH_PARAM}=${claim.id}`

  return (
    <PageCard title={t('invoices.detail.warrantyClaims.title')} testId="invoice-warranty-claims">
      {claims.map((claim) => (
        <div key={claim.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
          {mayOpen && invoice.workshop_order_id ? (
            <Link to={path(claim)} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline md:min-h-0">
              {label(claim)}
            </Link>
          ) : (
            <p className="font-medium">{label(claim)}</p>
          )}
          <ul className="text-sm text-muted-foreground">
            {invoice.items
              .filter((item) => item.warranty_claim_id === claim.id)
              .map((item) => (
                <li key={item.id}>{item.description}</li>
              ))}
          </ul>
        </div>
      ))}
    </PageCard>
  )
}
