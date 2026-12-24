import { ShieldAlert } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import type { Access } from '@/access/access'
import type { AdvertisingBlockResponse, BlockFlag, MarketingBlockState } from '@/api/customer-advertising-block'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { canLiftCustomerPrivacyObjection } from '@/features/actions/action-role-predicates'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { formatDate } from '@/lib/format'

function originLine(t: TFunction<'customers'>, state: MarketingBlockState): string {
  const source =
    state.origin === 'PERSON' ? (state.set_by_name ?? t('advertisingBlock.originStaff')) : t('advertisingBlock.originImport')
  const date = state.set_at ? formatDate(state.set_at) : t('advertisingBlock.dateUnknown')
  return t('advertisingBlock.origin', { source, date })
}

function removedLine(t: TFunction<'customers'>, state: MarketingBlockState): string | null {
  if (state.active || !state.removed_at) return null
  return [
    t('advertisingBlock.removed', {
      date: formatDate(state.removed_at),
      name: state.removed_by_name ?? t('advertisingBlock.originStaff'),
    }),
    state.removal_reason,
  ]
    .filter(Boolean)
    .join(' · ')
}

function BlockSection({
  flag,
  state,
  customerId,
  access,
}: {
  flag: BlockFlag
  state: MarketingBlockState
  customerId: string
  access: Access
}) {
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const navigate = useNavigate()
  const location = useLocation()
  const [, setSearchParams] = useSearchParams()
  const removed = removedLine(t, state)
  if (!state.active && !removed) return null
  const title = t(`advertisingBlock.${flag}.title`)
  if (!state.active) {
    return (
      <p className='text-sm text-muted-foreground' data-testid={`advertising-removed-${flag}`}>
        {title}: {removed}
      </p>
    )
  }
  const action = flag === 'mail_stop' ? actions.removeAdvertisingBlock : actions.liftPrivacyObjection
  return (
    <section className='space-y-2' data-testid={`advertising-block-${flag}`} aria-label={title}>
      <h3 className='font-medium'>{title}</h3>
      <p className='text-sm text-muted-foreground'>{originLine(t, state)}</p>
      {state.consent_event_id ? (
        <p className='text-sm font-medium' role='status'>
          {t('advertisingBlock.newConsent')}
        </p>
      ) : null}
      <RegistryActionButton
        className='min-h-11'
        action={action}
        record={{ id: customerId }}
        runContext={{ navigate, location, setSearchParams }}
        access={access}
      />
      {flag === 'privacy_objection' && !canLiftCustomerPrivacyObjection(access) ? (
        <p className='text-xs text-muted-foreground'>{t('advertisingBlock.adminOnly')}</p>
      ) : null}
    </section>
  )
}

/** Nothing while the customer never had a block; active blocks first, then when one was removed. */
export function AdvertisingBlockCard({
  state,
  access,
}: {
  state: AdvertisingBlockResponse
  access: Access
}) {
  const { t } = useTranslation('customers')
  const blocked = state.mail_stop.active || state.privacy_objection.active
  if (!blocked && !state.mail_stop.removed_at && !state.privacy_objection.removed_at) return null
  return (
    <Card className={blocked ? 'border-destructive' : undefined} data-testid='advertising-block-card'>
      <CardHeader className='flex-row items-center gap-2 space-y-0'>
        {blocked ? <ShieldAlert className='h-5 w-5 text-destructive' aria-hidden='true' /> : null}
        <CardTitle className='text-base'>
          {t(blocked ? 'advertisingBlock.blockedTitle' : 'advertisingBlock.historyTitle')}
        </CardTitle>
        <InfoHint label={t('advertisingBlock.hintLabel')}>{t('advertisingBlock.scope')}</InfoHint>
      </CardHeader>
      <CardContent className='space-y-4'>
        <BlockSection flag='privacy_objection' state={state.privacy_objection} customerId={state.customer_id} access={access} />
        <BlockSection flag='mail_stop' state={state.mail_stop} customerId={state.customer_id} access={access} />
      </CardContent>
    </Card>
  )
}
