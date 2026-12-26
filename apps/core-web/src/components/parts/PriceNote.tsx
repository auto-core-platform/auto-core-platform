import { useTranslation } from 'react-i18next'

export type PriceNoteProps = {
  groupCode?: string | null
  ruleName?: string | null
  belowCost?: boolean
  noPrice?: boolean
}

/** Under a part line: which price group and rule set the price, and what to check. Renders nothing without either. */
export function PriceNote({ groupCode, ruleName, belowCost, noPrice }: PriceNoteProps) {
  const { t } = useTranslation('common')
  const reason = groupCode
    ? [t('partsPrice.group', { code: groupCode }), ruleName].filter(Boolean).join(' · ')
    : null
  const warning = noPrice ? t('partsPrice.noPrice') : belowCost ? t('partsPrice.belowCost') : null
  if (!reason && !warning) return null
  return (
    <p className="mt-1 text-xs text-muted-foreground" data-testid="parts-price-note">
      {reason}
      {warning ? <span className="block text-destructive">{warning}</span> : null}
    </p>
  )
}
