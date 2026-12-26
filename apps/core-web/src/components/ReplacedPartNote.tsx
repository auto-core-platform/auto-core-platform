import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/utils'

/**
 * AUT-4581: the line names the part that was delivered instead of the ordered one. With `listPrice` the customer
 * price was kept although the new part's list price differs; parts desk and advisor see both.
 */
export function ReplacedPartNote({
  replacesItemNo,
  itemNo,
  listPrice,
  unitPrice,
}: {
  replacesItemNo?: string | null
  /** Named where the note does not sit on the line itself. */
  itemNo?: string | null
  listPrice?: number | string | null
  unitPrice?: number | string | null
}) {
  const { t } = useTranslation('common')
  if (!replacesItemNo) return null
  return (
    <div data-testid='replaced-part-note' className='text-xs text-muted-foreground'>
      {itemNo ? `${itemNo} ` : null}
      {t('replacedPart.replaces', { sku: replacesItemNo })}
      {listPrice === null || listPrice === undefined ? null : (
        <span className='block text-warning'>
          {t('replacedPart.priceKept', {
            listPrice: formatCurrency(Number(listPrice)),
            price: formatCurrency(Number(unitPrice)),
          })}
        </span>
      )}
    </div>
  )
}
