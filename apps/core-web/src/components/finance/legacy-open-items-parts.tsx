import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { CardSkeleton, TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LegacyOpenItem, LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { InstalmentList, InstalmentOverdueSummary } from './legacy-open-item-instalments'
import { SortableHead, type LegacyOpenItemSortProps } from './legacy-open-items-sort'
import { LegacyOpenItemsStandDate } from './legacy-open-items-stand'

function useItemLabels() {
  const { t } = useTranslation('finance')
  return {
    docType: (item: LegacyOpenItem) => {
      switch (item.doc_type) {
        case 'INVOICE':
          return t('legacyOpenItems.docType.INVOICE')
        case 'CREDIT_MEMO':
          return t('legacyOpenItems.docType.CREDIT_MEMO')
        case 'PAYMENT':
          return t('legacyOpenItems.docType.PAYMENT')
        case 'REFUND':
          return t('legacyOpenItems.docType.REFUND')
        case 'REMINDER_FEE':
          return t('legacyOpenItems.docType.REMINDER_FEE')
        default:
          return item.doc_type
      }
    },
    due: (item: LegacyOpenItem) => {
      const next = item.next_due_date ?? item.due_date
      return next ? formatDateShort(next) : t('legacyOpenItems.dueUnknown')
    },
  }
}

function CustomerName({ item }: { item: LegacyOpenItem }) {
  if (!item.customer_id) return <>{item.customer_name}</>
  return (
    <Link
      to={`/customers/${item.customer_id}`}
      data-testid='legacy-open-item-customer-link'
      className='inline-flex min-h-11 items-center text-primary hover:underline md:min-h-0'
    >
      {item.customer_name}
    </Link>
  )
}

function OverdueBadge({ item }: { item: LegacyOpenItem }) {
  const { t } = useTranslation('finance')
  return item.overdue ? (
    <Badge variant='destructive'>{t('legacyOpenItems.overdueSince', { count: item.days_overdue })}</Badge>
  ) : null
}

/** From two legal entities on: sums, balance date and age per legal entity instead of one mixed total. */
export function LegacyOpenItemEntityTotals({
  legalEntities,
  selected,
}: {
  legalEntities: LegacyOpenItemList['legal_entities']
  selected: string
}) {
  const { t } = useTranslation('finance')
  const picked = legalEntities.filter((entity) => entity.legal_entity_id === selected)
  return (
    <div className='space-y-2 text-sm' data-testid='legacy-open-items-entity-totals'>
      <ul className='space-y-2'>
        {(picked.length ? picked : legalEntities).map((entity) => (
          <li key={entity.legal_entity_id} className='space-y-1' data-testid='legacy-open-items-entity-total'>
            <p className='font-medium'>
              {t('legacyOpenItems.entityTotal', {
                name: entity.name,
                amount: formatCurrency(entity.remaining_amount, 'EUR'),
                overdue: formatCurrency(entity.overdue_amount, 'EUR'),
              })}
            </p>
            {entity.as_of ? <LegacyOpenItemsStandDate asOf={entity.as_of} /> : null}
          </li>
        ))}
      </ul>
      <p className='text-muted-foreground'>{t('legacyOpenItems.asOfNoteEntities')}</p>
    </div>
  )
}

/** Loading placeholder shaped like the list: table rows on desktop, cards on mobile. */
export function LegacyOpenItemsSkeleton() {
  const { t } = useTranslation('common')
  return (
    <div data-testid='legacy-open-items-skeleton' aria-busy='true'>
      <span role='status' className='sr-only'>
        {t('shell.loading')}
      </span>
      <div className='hidden lg:block'>
        <Table>
          <TableBody>
            <TableSkeleton cols={5} delayMs={0} />
          </TableBody>
        </Table>
      </div>
      <div className='space-y-2 lg:hidden'>
        <CardSkeleton lines={2} />
        <CardSkeleton lines={2} />
        <CardSkeleton lines={2} />
      </div>
    </div>
  )
}

function SettledBadge({ item }: { item: LegacyOpenItem }) {
  const { t } = useTranslation('finance')
  return Number(item.remaining_amount) === 0 ? (
    <Badge variant='secondary'>{t('legacyOpenItems.settled')}</Badge>
  ) : null
}

type ItemListProps = { items: LegacyOpenItem[]; withLegalEntity: boolean }

export function LegacyOpenItemsTable({ items, sort, onSortChange, withLegalEntity }: LegacyOpenItemSortProps & ItemListProps) {
  const { t } = useTranslation('finance')
  const labels = useItemLabels()
  return (
    <div className='hidden lg:block'>
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHead field='customer' label={t('legacyOpenItems.columns.customer')} sort={sort} onSortChange={onSortChange} />
            {withLegalEntity && <TableHead>{t('legacyOpenItems.columns.legalEntity')}</TableHead>}
            <TableHead>{t('legacyOpenItems.columns.docType')}</TableHead>
            <TableHead>{t('legacyOpenItems.columns.docNo')}</TableHead>
            <TableHead className='hidden xl:table-cell'>{t('legacyOpenItems.columns.docDate')}</TableHead>
            <SortableHead field='dueDate' label={t('legacyOpenItems.columns.dueDate')} sort={sort} onSortChange={onSortChange} />
            <TableHead className='hidden text-right xl:table-cell'>{t('legacyOpenItems.columns.original')}</TableHead>
            <SortableHead
              field='remaining'
              label={t('legacyOpenItems.columns.remaining')}
              className='text-right'
              sort={sort}
              onSortChange={onSortChange}
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id} data-testid='legacy-open-item-row'>
              <TableCell>
                <CustomerName item={item} />
              </TableCell>
              {withLegalEntity && <TableCell>{item.legal_entity_name}</TableCell>}
              <TableCell>{labels.docType(item)}</TableCell>
              <TableCell className='whitespace-nowrap'>{item.doc_no}</TableCell>
              <TableCell className='hidden xl:table-cell'>{formatDateShort(item.doc_date)}</TableCell>
              <TableCell>
                <span className='mr-2'>{labels.due(item)}</span>
                <OverdueBadge item={item} />
                <SettledBadge item={item} />
                <InstalmentOverdueSummary item={item} />
                <InstalmentList item={item} />
              </TableCell>
              <TableCell className='hidden text-right xl:table-cell'>{formatCurrency(item.original_amount, item.currency)}</TableCell>
              <TableCell className='text-right font-medium'>
                {formatCurrency(item.remaining_amount, item.currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

export function LegacyOpenItemsCards({ items, withLegalEntity }: ItemListProps) {
  const { t } = useTranslation('finance')
  const labels = useItemLabels()
  return (
    <ul className='space-y-3 lg:hidden'>
      {items.map((item) => (
        <li key={item.id} data-testid='legacy-open-item-card'>
          <Card>
            <CardContent className='space-y-1 p-4'>
              <div className='flex items-start justify-between gap-2'>
                <span className='font-medium'>
                  <CustomerName item={item} />
                </span>
                <span className='font-semibold'>{formatCurrency(item.remaining_amount, item.currency)}</span>
              </div>
              <p className='text-sm text-muted-foreground'>
                {labels.docType(item)} {item.doc_no}
              </p>
              {withLegalEntity && (
                <p className='text-sm text-muted-foreground'>
                  {t('legacyOpenItems.columns.legalEntity')}: {item.legal_entity_name}
                </p>
              )}
              <p className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
                <span>{t('legacyOpenItems.columns.dueDate')}: {labels.due(item)}</span>
                <OverdueBadge item={item} />
                <SettledBadge item={item} />
              </p>
              <InstalmentOverdueSummary item={item} />
              <InstalmentList item={item} />
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  )
}
