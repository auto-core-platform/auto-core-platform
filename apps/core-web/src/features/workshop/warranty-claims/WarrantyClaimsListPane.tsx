import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { WarrantyClaim } from '@/api/types'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage } from '@/lib/error-utils'
import { WarrantyClaimList } from './WarrantyClaimList'

type WarrantyClaimsListPaneProps = {
  isLoading: boolean
  error: unknown
  allClaims: WarrantyClaim[]
  visibleClaims: WarrantyClaim[]
  activeClaimId: string | null
  onSelect: (claimId: string) => void
  /** Empty-state action ("Garantieantrag anlegen"). */
  emptyAction: ReactNode
}

/** Load error, loading, empty state or the claim list: one state at a time. */
export function WarrantyClaimsListPane({
  isLoading,
  error,
  allClaims,
  visibleClaims,
  activeClaimId,
  onSelect,
  emptyAction,
}: WarrantyClaimsListPaneProps) {
  const { t } = useTranslation('workshop')

  if (error) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {getErrorMessage(error, t('warrantyClaimsPage.loadError'))}
      </p>
    )
  }
  if (isLoading) {
    return (
      <div role='status' aria-busy='true'>
        <span className='sr-only'>{t('warrantyClaimsPage.loading')}</span>
        <CardSkeleton />
      </div>
    )
  }
  if (allClaims.length === 0) {
    return (
      <div className='flex flex-col items-start gap-3 rounded-lg border border-dashed p-4'>
        <p className='text-sm text-muted-foreground'>{t('warrantyClaimsPage.emptyText')}</p>
        {emptyAction}
      </div>
    )
  }
  return <WarrantyClaimList claims={visibleClaims} activeClaimId={activeClaimId} onSelect={onSelect} />
}
