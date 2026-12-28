import { useTranslation } from 'react-i18next'
import type { Vendor } from '@/api/types'

/** Why a search hit matches when the name does not explain it (AUT-3706). */
export function VendorSearchMatchLine({ match }: { match: Vendor['search_match'] }) {
    const { t } = useTranslation('finance')
    if (!match) return null
    return (
        <span className="block text-xs break-words text-muted-foreground">
            {t(`vendors.list.match.${match.field}`)} {match.value}
        </span>
    )
}
