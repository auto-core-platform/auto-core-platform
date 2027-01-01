import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Phone } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { TyreSet } from '@/api/tyre-storage'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreSetCustomerInformedAction, createTyreSetNewQuoteAction } from '@/features/actions/tyre-set-row-actions'
import { formatDate } from '@/lib/format'
import { useCustomerInformedContext } from './use-customer-informed'

/** AUT-4196: what to do about worn or old tyres, right where the finding is shown: call, quote, note the call. */
export function TyreReplacementFollowUp({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const context = useCustomerInformedContext()
  const informed = useMemo(() => createTyreSetCustomerInformedAction(t), [t])
  const quote = useMemo(() => createTyreSetNewQuoteAction(t), [t])
  return (
    <div className="space-y-2 text-foreground" data-testid="tyre-replacement-follow-up">
      <div className="flex flex-wrap gap-2">
        {tyreSet.customerPhone ? (
          <Button variant="outline" className="min-h-11" asChild>
            <a href={`tel:${tyreSet.customerPhone}`}>
              <Phone className="h-4 w-4" aria-hidden />
              {t('tyreStorage.replacement.call', { phone: tyreSet.customerPhone })}
            </a>
          </Button>
        ) : null}
        <CustomerOtherPhones phones={tyreSet.customerFurtherPhones} shown={[tyreSet.customerPhone]} callable />
        {quote.isAllowed(access) && quote.isEnabled(tyreSet) ? (
          <Button variant="outline" className="min-h-11" asChild>
            <Link data-action-id={quote.id} to={quote.href(tyreSet)}>
              <quote.icon className="h-4 w-4" aria-hidden />
              {quote.label}
            </Link>
          </Button>
        ) : null}
        <RegistryActionButton action={informed} record={tyreSet} runContext={context} access={access}
          loading={context.pending} className="min-h-11" />
      </div>
      {tyreSet.customerInformedAt ? (
        <p data-testid="tyre-customer-informed">{t('tyreStorage.replacement.informedOn', { date: formatDate(tyreSet.customerInformedAt) })}</p>
      ) : null}
    </div>
  )
}
