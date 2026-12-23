import { useTranslation } from 'react-i18next'
import { tyreOwnerText, type TyreOwnerNotice } from './tyre-owner'

/** Red owner line. */
export function TyreOwnerWarning({ notice }: { notice: TyreOwnerNotice | null }) {
  const { t } = useTranslation('inventory')
  if (!notice) return null
  return <p data-testid="tyre-owner-warning" role="alert" className="text-sm font-medium text-destructive">{tyreOwnerText(notice, t)}</p>
}
