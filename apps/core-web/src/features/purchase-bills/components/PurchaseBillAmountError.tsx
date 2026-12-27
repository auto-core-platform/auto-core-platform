import { useTranslation } from 'react-i18next'

/** Field error of an amount that cannot be read; same wording as the payment dialog. */
export function PurchaseBillAmountError({ id, minus = false, tooPrecise = false }: { id: string; minus?: boolean; tooPrecise?: boolean }) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useTranslation('finance')
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-destructive">
      {tooPrecise ? tCommon('inputErrors.unitPriceDecimals') : t(minus ? 'purchaseBills.form.minusInPrice' : 'purchaseBills.payment.errors.amountFormat')}
    </p>
  )
}
