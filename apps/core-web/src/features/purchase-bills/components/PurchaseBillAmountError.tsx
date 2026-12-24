import { useTranslation } from 'react-i18next'

/** Field error of an amount that cannot be read; same wording as the payment dialog. */
export function PurchaseBillAmountError({ id, minus = false }: { id: string; minus?: boolean }) {
  const { t } = useTranslation('finance')
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-destructive">
      {t(minus ? 'purchaseBills.form.minusInPrice' : 'purchaseBills.payment.errors.amountFormat')}
    </p>
  )
}
