import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { WarrantyClaim } from '@/api/types'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { formatDate } from '@/lib/format'
import { warrantyClaimTypeLabel } from './warranty-claim-form'

/** AUT-4234: a claim filed again and the claim it came from link to each other. */
export function ClaimRefileLinks({ claim, claims }: { claim: WarrantyClaim; claims: WarrantyClaim[] }) {
  const { t } = useTranslation('workshop')
  const links = [
    { key: 'warranty.editor.refiledFrom', other: claims.find((item) => item.id === claim.refiledFromClaimId) },
    { key: 'warranty.editor.refiledAs', other: claims.find((item) => item.refiledFromClaimId === claim.id) },
  ] as const

  return links.map(({ key, other }) =>
    other ? (
      <Link
        key={key}
        to={{ search: new URLSearchParams({ [WARRANTY_CLAIM_SEARCH_PARAM]: other.id }).toString() }}
        replace
        className='flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline md:min-h-0'
      >
        {t(key, { claim: `${warrantyClaimTypeLabel(other.type)}, ${formatDate(other.createdAt)}` })}
      </Link>
    ) : null,
  )
}
