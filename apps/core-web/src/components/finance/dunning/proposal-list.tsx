import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { DunningProposal, DunningProposalNotice } from '@/api/dunning'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

const money = (value: string) => formatCurrency(Number(value), 'EUR')

type Props = {
  proposal: DunningProposal
  deselected: ReadonlySet<string>
  onToggle: (invoiceIds: readonly string[], selected: boolean) => void
}

function CustomerNotice({ notice, deselected, onToggle }: Omit<Props, 'proposal'> & { notice: DunningProposalNotice }) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const ids = notice.positions.map((position) => position.invoiceId)
  const selected = ids.filter((id) => !deselected.has(id)).length
  const checked = selected === ids.length ? true : selected === 0 ? false : 'indeterminate'
  return (
    <li className='rounded-lg border p-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='inline-flex size-11 items-center justify-center'>
          <Checkbox
            checked={checked}
            aria-label={t('dunning.proposal.selectCustomer', { name: notice.customerName })}
            onCheckedChange={(value) => onToggle(ids, value === true)}
          />
        </span>
        <Button
          type='button'
          variant='ghost'
          className='min-h-11 min-w-0 flex-1 justify-start gap-2 px-1 text-left'
          aria-expanded={open}
          data-action-exempt='ui-state'
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDown aria-hidden='true' /> : <ChevronRight aria-hidden='true' />}
          <span className='truncate font-medium'>{notice.customerName}</span>
        </Button>
        <Badge variant='secondary'>{t('dunning.level', { level: notice.level })}</Badge>
      </div>
      <p className='pl-13 text-sm text-muted-foreground'>
        {t('dunning.proposal.sum', { open: money(notice.outstandingTotal), fee: money(notice.feeTotal) })}
        {notice.hasCredit ? ` · ${t('dunning.proposal.hasCredit')}` : ''}
      </p>
      {notice.feeWithheldCount > 0 ? (
        <p className='pl-13 text-sm text-muted-foreground'>
          {t('dunning.proposal.feeWithheld', { count: notice.feeWithheldCount })}
        </p>
      ) : null}
      {open ? (
        <ul className='mt-2 space-y-1 border-t pt-2'>
          {notice.positions.map((position) => {
            const number = position.invoiceNumber ?? t('receivables.draftNumber')
            return (
              <li key={position.invoiceId} className='flex flex-wrap items-center gap-2 text-sm'>
                <span className='inline-flex size-11 items-center justify-center'>
                  <Checkbox
                    checked={!deselected.has(position.invoiceId)}
                    aria-label={t('dunning.proposal.selectInvoice', { number })}
                    onCheckedChange={(value) => onToggle([position.invoiceId], value === true)}
                  />
                </span>
                <Link
                  className='inline-flex min-h-11 items-center font-medium underline underline-offset-2'
                  to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', position.invoiceId)}
                >
                  {number}
                </Link>
                <span className='text-muted-foreground'>
                  {t('dunning.proposal.position', {
                    due: formatDateShort(position.dueDate),
                    days: position.daysOverdue,
                    level: position.level,
                  })}
                </span>
                <span className='ml-auto'>{money(position.outstanding)}</span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}

export function ProposalList({ proposal, deselected, onToggle }: Props) {
  const { t } = useTranslation('finance')
  return (
    <div className='space-y-3'>
      {proposal.paymentTermMissing.length > 0 ? (
        <p role='status' className='text-sm text-muted-foreground'>
          {t('dunning.proposal.termMissing', { count: proposal.paymentTermMissing.length })}
        </p>
      ) : null}
      {proposal.notices.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('dunning.proposal.empty')}</p>
      ) : (
        <ul className='space-y-2'>
          {proposal.notices.map((notice) => (
            <CustomerNotice key={notice.customerId} notice={notice} deselected={deselected} onToggle={onToggle} />
          ))}
        </ul>
      )}
    </div>
  )
}
