import { useTranslation } from 'react-i18next'

import type { WarrantyClaim } from '@/api/types'
import { partialApproval } from './claim-billing'
import { formatEur } from './warranty-claim-form'

type ClaimDifferenceProps = {
  claim: WarrantyClaim
  /** Where billing is decided: says that ACP does not move the difference by itself. */
  notSplit?: boolean
}

/** AUT-4229: both amounts of a partial approval, the difference and who bears it. Nothing otherwise. */
export function ClaimDifference({ claim, notSplit = false }: ClaimDifferenceProps) {
  const { t } = useTranslation('workshop')
  const partial = partialApproval(claim)
  if (!partial) return null
  return (
    <span className="block text-sm" data-testid="claim-difference">
      <span className="block tabular-nums">
        {t('warranty.difference.amounts', {
          approved: formatEur(partial.approvedCents / 100),
          claimed: formatEur(partial.claimedCents / 100),
        })}
      </span>
      <span className="block font-medium tabular-nums text-warning">
        {t('warranty.difference.borneBy', {
          amount: formatEur(partial.differenceCents / 100),
          bearer: partial.bearer
            ? t(`warranty.difference.bearer.${partial.bearer}`)
            : t('warranty.difference.bearerOpen'),
        })}
      </span>
      {notSplit && <span className="block text-muted-foreground">{t('warranty.difference.notSplit')}</span>}
    </span>
  )
}
