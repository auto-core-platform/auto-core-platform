import { useTranslation } from 'react-i18next'

/** Field error of an amount that cannot be read; same wording as the payment dialog. */
export function PurchaseBillAmountError({ id }: { id: string }) {
  const { t } = useTranslation('finance')
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-destructive">
      {t('purchaseBills.payment.errors.amountFormat')}
    </p>
  )
}
