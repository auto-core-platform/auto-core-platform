import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { useCustomerErasureStatus, type CustomerErasureStatus } from '@/api/customer-gdpr'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { canEraseCustomerData } from '@/features/actions/action-role-predicates'
import { createCustomerGdprActions, type CustomerGdprContext } from '@/features/actions/customer-gdpr-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ACTION_DIALOG_SEARCH_PARAM } from '@/features/actions/use-action-dialog-param'
import { formatDate } from '@/lib/format'
import { ErasureStateBadge } from '../gdpr/ErasureStatusSections'

function StatusText({ status }: { status: CustomerErasureStatus | undefined }) {
  const { t } = useTranslation('customers')
  if (status?.state === 'READY_FOR_ERASURE') {
    return <p className='text-sm font-medium' data-testid='gdpr-card-ready-text'>{t('erasure.readyBanner')}</p>
  }
  if (status?.erasureRequestedAt && status.erasureResponseDueAt) {
    return (
      <p className='text-sm text-muted-foreground' data-testid='gdpr-card-pending-text'>
        {t('erasure.pendingSummary', {
          requestedAt: formatDate(status.erasureRequestedAt),
          dueAt: formatDate(status.erasureResponseDueAt),
        })}
      </p>
    )
  }
  return <p className='text-sm text-muted-foreground'>{t('erasure.cardDescription')}</p>
}

/**
 * State of the erasure on the consent tab (AUT-2819). The button opens the one erase dialog, which belongs to the
 * "Datenschutz" card of the same page and answers `?action=`.
 */
export function CustomerGdprErasureCard({ customerId }: { customerId: string }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const allowed = canEraseCustomerData(access)
  const { data: status } = useCustomerErasureStatus(customerId, allowed)
  const [, setSearchParams] = useSearchParams()
  const erase = useMemo(() => createCustomerGdprActions(t).find((action) => action.id === ids.customerGdprErase), [t])

  if (!allowed || !erase) return null

  const context: CustomerGdprContext = {
    gdpr: {
      openErase: () =>
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous)
            next.set(ACTION_DIALOG_SEARCH_PARAM, ids.customerGdprErase)
            return next
          },
          { replace: true },
        ),
    },
    navigate: () => {},
  }

  return (
    <Card data-testid='customer-gdpr-erasure-card'>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <ShieldAlert className='h-4 w-4 text-muted-foreground' />
            <CardTitle>{t('erasure.cardTitle')}</CardTitle>
            <InfoHint label={t('erasure.legalHintLabel')}>{t('erasure.legalHintText')}</InfoHint>
          </div>
          {status ? <ErasureStateBadge status={status} /> : null}
        </div>
      </CardHeader>
      <CardContent className='space-y-3'>
        <StatusText status={status} />
        <RegistryActionButton
          variant='destructive'
          className='min-h-11'
          action={erase}
          record={{ id: customerId }}
          runContext={context}
          access={access}
        />
      </CardContent>
    </Card>
  )
}
