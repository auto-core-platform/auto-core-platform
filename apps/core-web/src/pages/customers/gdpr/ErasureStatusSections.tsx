import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCompleteErasureResponse,
  type CustomerErasureBlockerItem,
  type CustomerErasureStatus,
} from '@/api/customer-gdpr'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { BlockerPageLinks, type BlockerPage } from './BlockerPageLinks'

const STATE_BADGES = {
  ERASED: ['erasure.states.erased', 'secondary'],
  READY_FOR_ERASURE: ['erasure.states.readyForErasure', 'default'],
  PENDING_BLOCKED: ['erasure.states.pendingBlocked', 'outline'],
  PENDING_REPLY: ['erasure.states.pendingReply', 'outline'],
  BLOCKED: ['erasure.states.blocked', 'destructive'],
  ELIGIBLE: ['erasure.states.eligible', 'outline'],
} as const

export function ErasureStateBadge({ status }: { status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  const [labelKey, variant] = STATE_BADGES[status.state]
  return <Badge variant={variant} data-testid='gdpr-erasure-state-badge'>{t(labelKey)}</Badge>
}

/** The items as one line of the letter to the customer. */
function blockerListText(t: TFunction<'customers'>, items: CustomerErasureBlockerItem[]): string {
  return items
    .map((item) => {
      const name = `${t(`erasure.categories.${item.category}`)} ${item.reference}`
      return item.amount === null ? name : `${name} (${formatCurrency(item.amount, item.currency ?? undefined)})`
    })
    .join(', ')
}

/** Receivables and credits apart, and one sum per currency: they are never added into one figure. */
function blockerTotals(t: TFunction<'customers'>, items: CustomerErasureBlockerItem[]): string {
  const sumsByCurrency = (selected: CustomerErasureBlockerItem[]) => {
    const cents = new Map<string, number>()
    for (const { amount, currency } of selected) {
      if (amount === null) continue
      const key = currency ?? 'EUR'
      cents.set(key, (cents.get(key) ?? 0) + Math.round(Number(amount) * 100))
    }
    return [...cents].map(([currency, sum]) => formatCurrency(sum / 100, currency)).join(' + ')
  }
  const receivables = sumsByCurrency(items.filter((item) => item.category !== 'OPEN_CREDIT'))
  const credits = sumsByCurrency(items.filter((item) => item.category === 'OPEN_CREDIT'))
  return [
    receivables && t('erasure.totalReceivables', { amount: receivables }),
    credits && t('erasure.totalCredits', { amount: credits }),
  ].filter(Boolean).join(', ')
}

function LinkedBlockers({ category, pages }: { category: 'STORED_TYRE_SET' | 'OPEN_LOANER_FEE'; pages: BlockerPage[] }) {
  const { t } = useTranslation('customers')
  if (pages.length === 0) return null
  return (
    <div>
      <p className='font-medium'>{t(`erasure.categories.${category}`)}</p>
      <BlockerPageLinks pages={pages} />
    </div>
  )
}

/** How to clear an item that has no obvious way out. */
function BlockerHints({ items }: { items: CustomerErasureBlockerItem[] }) {
  const { t } = useTranslation('customers')
  const hints = [
    ...(items.some((item) => item.legacy) ? [t('erasure.legacyHint')] : []),
    ...(items.some((item) => item.credited) ? [t('erasure.creditedHint')] : []),
  ]
  return hints.map((hint) => <p key={hint} className='text-xs text-muted-foreground'>{hint}</p>)
}

/** Everything that blocks the erasure in one list: open items, orders, stored tyre sets, loaners out and their open costs. */
function BlockedSummary({ blockers }: { blockers: CustomerErasureStatus['blockers'] }) {
  const { t } = useTranslation('customers')
  const tyreSets = blockers.items.flatMap((item) => item.tyreSet ?? [])
  const loanerFees = blockers.items.flatMap((item) => item.loanerFee ?? [])
  const others = blockers.items.filter((item) => !item.tyreSet && !item.loanerFee)
  const totals = blockerTotals(t, others)
  return (
    <div className='space-y-2' data-testid='gdpr-erasure-blocked-summary'>
      <p className='text-sm font-medium text-destructive'>
        {totals
          ? t('erasure.blockedSummary', { count: blockers.totalCount, amount: totals })
          : t('erasure.blockedSummaryNoAmount', { count: blockers.totalCount })}
      </p>
      <div className='max-h-48 space-y-1.5 overflow-y-auto rounded-md border p-3 text-sm' data-testid='gdpr-erasure-blockers-list'>
        {others.length > 0 ? (
          <ul className='space-y-1.5'>
            {others.map((item) => (
              <li key={`${item.category}-${item.id}`} className='flex flex-wrap items-center justify-between gap-2'>
                <span>
                  <span className='font-medium'>{t(`erasure.categories.${item.category}`)}</span>
                  {' · '}
                  <span className='font-mono text-xs'>{item.reference}</span>
                </span>
                {item.amount === null ? null : <span className='font-medium tabular-nums'>{formatCurrency(item.amount, item.currency ?? undefined)}</span>}
              </li>
            ))}
          </ul>
        ) : null}
        <LinkedBlockers category='STORED_TYRE_SET' pages={tyreSets} />
        <LinkedBlockers category='OPEN_LOANER_FEE' pages={loanerFees} />
      </div>
      <BlockerHints items={others} />
    </div>
  )
}

function ReplyTask({ customerId, status }: { customerId: string; status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  const complete = useCompleteErasureResponse(customerId)
  const [copied, setCopied] = useState(false)
  const date = status.erasureRequestedAt ? formatDate(status.erasureRequestedAt) : ''
  const list = blockerListText(t, status.blockers.items)
  const draft = list ? t('erasure.replyDraft', { date, list }) : t('erasure.replyDraftNoOpenItems', { date })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      setCopied(true)
      toast.success(t('erasure.replyCopied'))
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t('erasure.replyCopyFailed'))
    }
  }

  const markReplied = async () => {
    try {
      await complete.mutateAsync()
      toast.success(t('erasure.responseCompleteSuccess'))
    } catch (failure: unknown) {
      toast.error(getErrorMessage(failure, t('erasure.responseCompleteFailed')))
    }
  }

  return (
    <div className='space-y-2 rounded-md border bg-muted/30 p-3 text-sm' data-testid='gdpr-erasure-reply-task'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='font-medium'>{t('erasure.replyTaskTitle')}</span>
        {status.erasureResponseCompletedAt ? (
          <Badge variant='secondary'>{t('erasure.replyCompleted')}</Badge>
        ) : status.erasureResponseDueAt ? (
          <Badge variant='outline'>{t('erasure.replyDue', { date: formatDate(status.erasureResponseDueAt) })}</Badge>
        ) : null}
      </div>
      {/* Built from what is open now, so after the reply it would no longer be the text that was sent. */}
      {status.erasureResponseCompletedAt ? null : (
        <>
          <p className='whitespace-pre-line text-xs text-muted-foreground' data-testid='gdpr-erasure-reply-draft'>{draft}</p>
          <div className='flex flex-wrap gap-2'>
            <Button type='button' size='sm' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void copy()}>
              {copied ? <Check className='mr-1.5 h-3.5 w-3.5' /> : <Copy className='mr-1.5 h-3.5 w-3.5' />}
              {t('erasure.copyReply')}
            </Button>
            <Button
              type='button'
              size='sm'
              variant='secondary'
              className='min-h-11'
              disabled={complete.isPending}
              data-action-id={ENTITY_ACTION_IDS.customerGdprCompleteResponse}
              onClick={() => void markReplied()}
            >
              {t('erasure.markReplied')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

function ErasureNotices({ status }: { status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  return (
    <>
      {status.dataReturned ? (
        <p className='text-sm font-medium text-destructive' data-testid='gdpr-data-returned'>{t('erasure.dataReturned')}</p>
      ) : null}
      {status.state === 'READY_FOR_ERASURE' ? (
        <div className='rounded-md border border-primary/40 bg-primary/5 p-3 text-sm font-medium' data-testid='gdpr-ready-banner'>
          {t('erasure.readyBanner')}
        </div>
      ) : null}
      {status.blockers.blocked ? <BlockedSummary blockers={status.blockers} /> : null}
      {!status.blockers.blocked && status.state !== 'PENDING_REPLY' ? (
        <p className='text-sm text-muted-foreground'>{t('erasure.readyToEraseHint')}</p>
      ) : null}
      {status.erasureRequestedAt ? null : (
        <p className='text-sm font-medium' data-testid='gdpr-reply-first-hint'>{t('erasure.replyFirstHint')}</p>
      )}
    </>
  )
}

/** Where the erasure of one customer stands: what blocks it, the recorded request and the reply to the customer. */
export function ErasureStatusSections({ customerId, status }: { customerId: string; status: CustomerErasureStatus }) {
  const { t } = useTranslation('customers')
  const requested = Boolean(status.erasureRequestedAt)
  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <ErasureStateBadge status={status} />
        {requested ? <Badge variant='secondary' data-testid='gdpr-marketing-locked-badge'>{t('erasure.marketingLocked')}</Badge> : null}
      </div>
      {status.erased ? null : <ErasureNotices status={status} />}
      {requested && !status.erased ? <ReplyTask customerId={customerId} status={status} /> : null}
    </div>
  )
}
