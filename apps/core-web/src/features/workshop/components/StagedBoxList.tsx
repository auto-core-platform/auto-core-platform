import { useState, type ReactNode } from 'react'
import { Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useWorkshopStagedBoxes, type WorkshopStagedBox } from '@/api/workshop'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime } from '@/lib/format'
import { filterStagedBoxes } from '../staged-box-search'
import { formatToteLabel, toteSlipHref } from '../tote-slip'

function BoxFact({ label, value }: { label: string; value: string }) {
  return (
    <div className='min-w-0'>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className='break-words tabular-nums'>{value}</dd>
    </div>
  )
}

function StagedBoxCard({ box }: { box: WorkshopStagedBox }) {
  const { t } = useTranslation('workshop')
  const toteLabel = formatToteLabel(box.toteCode, box.toteName)
  const dash = t('toteSlip.emDash')
  return (
    <li className='space-y-3 rounded-md border p-3' data-testid='staged-box'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='min-w-0 break-words text-base font-semibold'>{toteLabel}</h2>
        {box.overdue ? (
          <Badge variant='outline' className='border-warning/40 bg-warning/10 text-warning'>
            {t('pick.staged.overdue')}
          </Badge>
        ) : null}
      </div>
      <Link
        to={`/workshop/orders/${box.orderId}`}
        className='inline-flex min-h-11 items-center font-medium underline underline-offset-4'
      >
        {box.orderNumber}
      </Link>
      <dl className='grid grid-cols-2 gap-2 text-sm'>
        <BoxFact label={t('pick.queue.columns.mechanic')} value={box.mechanicName || dash} />
        <BoxFact label={t('pick.staged.stagedAt')} value={box.stagedAt ? formatDateTime(box.stagedAt) : dash} />
        <BoxFact label={t('pick.staged.stagedBy')} value={box.stagedByName || dash} />
      </dl>
      <Button asChild variant='outline' className='min-h-11 w-full'>
        <Link to={toteSlipHref(box.orderId, box.mechanicName, toteLabel)}>
          <Printer className='mr-2 h-4 w-4' />
          {t('pick.drawer.printSlip')}
        </Link>
      </Button>
    </li>
  )
}

function StagedBoxResults({ search }: { search: string }) {
  const { t } = useTranslation('workshop')
  const { data, isLoading, isError } = useWorkshopStagedBoxes()
  const message = (text: string): ReactNode => (
    <Empty className='border p-6 md:p-6'>
      <EmptyDescription>{text}</EmptyDescription>
    </Empty>
  )

  if (isLoading) return <Skeleton className='h-40 rounded-md' />
  if (isError || !data) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('pick.staged.loadFailed')}
      </p>
    )
  }
  if (data.data.length === 0) return message(t('pick.staged.empty'))

  const boxes = filterStagedBoxes(data.data, search)
  if (boxes.length === 0) return message(t('pick.staged.noMatch'))

  return (
    <ul className='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
      {boxes.map((box) => (
        <StagedBoxCard key={box.orderId} box={box} />
      ))}
    </ul>
  )
}

/** "Bereitgelegt" (AUT-4092): every box that still holds parts, with its slip. */
export function StagedBoxList() {
  const { t } = useTranslation('workshop')
  const [search, setSearch] = useState('')
  return (
    <div className='space-y-3'>
      <Input
        type='search'
        className='h-11 max-w-md'
        placeholder={t('pick.staged.search')}
        aria-label={t('pick.staged.search')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <StagedBoxResults search={search} />
    </div>
  )
}
