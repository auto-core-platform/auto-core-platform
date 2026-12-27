import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useSupplierReturns, type SupplierReturn } from '@/api/supplier-returns'
import { LoadMoreButton } from '@/components/list/LoadMoreButton'
import { PageLoader } from '@/components/ui/PageLoader'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSupplierReturnListActions } from '@/features/actions/supplier-return-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { formatCurrency } from '@/lib/format'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { DeadlineBadge } from './DeadlineBadge'
import { NewReturnDialog } from './NewReturnDialog'

const NO_RECORD = {}

function ReturnRow({ record }: { record: SupplierReturn }) {
  const { t } = useTranslation('finance')
  return (
    <li data-testid='supplier-return-row'>
      <Link to={`/supplier-returns/${record.id}`} className='block min-h-11 space-y-1 py-3 hover:bg-muted/50'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='font-medium underline'>{record.returnNumber}</span>
          <Badge variant='secondary'>{t(`supplierReturns.status.${record.status}`)}</Badge>
          <DeadlineBadge record={record} />
        </div>
        <p className='text-sm'>{record.vendorName}</p>
        <p className='break-words text-sm text-muted-foreground'>
          {record.lines.map((line) => `${line.quantity}× ${line.description} (${t(`supplierReturns.reasons.${line.reason}`)})`).join(', ')}
        </p>
        {record.expectedAmount !== null && (
          <p className='text-sm'>{t('supplierReturns.line.expected', { amount: formatCurrency(record.expectedAmount) })}</p>
        )}
      </Link>
    </li>
  )
}

function ReturnList({ openOnly }: { openOnly: boolean }) {
  const { t } = useTranslation('finance')
  const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } = useSupplierReturns(openOnly)
  if (isLoading) return <PageLoader />
  if (!data) return <p role='alert' className='text-destructive'>{t('supplierReturns.loadFailed')}</p>
  if (data.length === 0) return <p className='text-muted-foreground'>{t(openOnly ? 'supplierReturns.list.emptyOpen' : 'supplierReturns.list.empty')}</p>
  return (
    <div className='space-y-3'>
      <Card>
        <CardContent className='py-0'>
          <ul className='divide-y'>
            {data.map((record) => <ReturnRow key={record.id} record={record} />)}
          </ul>
        </CardContent>
      </Card>
      {isError && <p role='alert' className='text-destructive'>{t('supplierReturns.loadFailed')}</p>}
      {hasNextPage && <LoadMoreButton isLoading={isFetchingNextPage} onLoadMore={() => void fetchNextPage()} />}
    </div>
  )
}

/** AUT-3298: returns to suppliers, open ones first by their deadline. */
export default function SupplierReturnList() {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [openOnly, setOpenOnly] = useState(true)
  const [creating, setCreating] = useState(false)
  const actions = useMemo(() => createSupplierReturnListActions(t), [t])
  const definitions = useMemo(() => [actions.create], [actions])
  const context = useMemo(() => ({ open: () => setCreating(true) }), [])
  usePublishPageActions(definitions, NO_RECORD, context, access)
  return (
    <div className='p-4 md:p-6'>
      <div className={PAGE_HEADER_ROW}>
        <h1 className='text-2xl font-semibold tracking-tight'>{t('supplierReturns.list.title')}</h1>
        <RegistryActionButton action={actions.create} record={NO_RECORD} runContext={context} access={access} variant='default' />
      </div>
      <Label className='mb-4 flex min-h-11 w-fit items-center gap-2'>
        {/* A native box: the Radix checkbox here splits one more chunk off the startup bundle. */}
        <input type='checkbox' className='size-5 accent-primary' checked={openOnly} data-action-exempt='ui-state' onChange={(event) => setOpenOnly(event.target.checked)} />
        {t('supplierReturns.list.openOnly')}
      </Label>
      <ReturnList openOnly={openOnly} />
      {creating && <NewReturnDialog onClose={() => setCreating(false)} />}
    </div>
  )
}
