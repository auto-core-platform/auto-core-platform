import { useTranslation } from 'react-i18next'
import type { LoanerProtocol } from '@/api/loaner-protocol'
import { formatCurrency } from '@/lib/format'

type Terms = NonNullable<LoanerProtocol['terms']>

/** The deductible stands large on page 1 of the protocol and above the signature. */
export function LoanerDeductibleBox({ terms }: { terms: LoanerProtocol['terms'] }) {
  const { t } = useTranslation('workshop')
  if (!terms?.deductibleCents) return null
  return (
    <p className='rounded-lg border-2 border-foreground p-3 text-lg font-bold' data-testid='loaner-deductible'>
      {t('loanerProtocol.deductible', { amount: formatCurrency(terms.deductibleCents / 100) })}
    </p>
  )
}

/** The frozen terms text with the rate of the loan and the insurance note. */
export function LoanerTermsText({ terms }: { terms: Terms }) {
  const { t } = useTranslation('workshop')
  const km =
    terms.freeKm && terms.pricePerKmCents
      ? t('loanerProtocol.kmIncluded', { km: terms.freeKm, price: formatCurrency(terms.pricePerKmCents / 100) })
      : null
  const rate =
    terms.dailyRateCents == null
      ? `${t('loanerPrint.dailyRate')}: ${t('loanerPrint.emDash')}`
      : terms.dailyRateCents === 0
        ? t('loanerProtocol.free')
        : [t('loanerProtocol.perDay', { amount: formatCurrency(terms.dailyRateCents / 100) }), km].filter(Boolean).join(' · ')
  return (
    <div className='space-y-2 text-sm' data-testid='loaner-terms-text'>
      <p className='font-medium'>{rate}</p>
      {terms.returnPlace ? (
        <p>
          {t('loanerProtocol.returnPlace')}: {terms.returnPlace}
        </p>
      ) : null}
      {terms.text.split(/\n{2,}/).map((paragraph, index) => (
        <p key={index} className='whitespace-pre-wrap'>
          {paragraph}
        </p>
      ))}
      {terms.insuranceNote ? <p>{t('loanerProtocol.insurance', { note: terms.insuranceNote })}</p> : null}
      <p className='text-xs text-muted-foreground'>{t('loanerProtocol.version', { version: terms.version })}</p>
    </div>
  )
}
