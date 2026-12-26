import type { ComponentProps } from 'react'

import type { useClaimBrand } from '@/features/workshop/warranty-claims/use-claim-brand'
import { AnswerImportDialog } from './AnswerImportDialog'
import { ClaimBrandFields } from './ClaimBrandFields'
import { PortalSubmitDialog } from './PortalSubmitDialog'

type ClaimBrandSectionProps = Omit<ComponentProps<typeof ClaimBrandFields>, 'brand'> & {
  claimBrand: ReturnType<typeof useClaimBrand>
  busyAction: string | null
}

/** The brand part of the claim editor with its two dialogs. Nothing for a brand without a setting. */
export function ClaimBrandSection({ claimBrand, busyAction, ...fields }: ClaimBrandSectionProps) {
  const { brand } = claimBrand
  if (!brand) return null
  return (
    <>
      <ClaimBrandFields {...fields} brand={brand} />
      {claimBrand.submitOpen && (
        <PortalSubmitDialog
          open
          initialNumber={fields.draft.externalReference}
          isSubmitting={busyAction === 'SUBMITTED_EXTERNALLY'}
          onOpenChange={claimBrand.setSubmitOpen}
          onConfirm={(number) => void claimBrand.submitInPortal(number)}
        />
      )}
      {brand.brandId != null && (
        <AnswerImportDialog open={claimBrand.importOpen} brandId={brand.brandId} onOpenChange={claimBrand.setImportOpen} />
      )}
    </>
  )
}
