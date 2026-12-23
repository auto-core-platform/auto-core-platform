import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { LegacyOpenItemCustomerTotals } from '@/api/useLegacyOpenItems'
import { formatCurrency } from '@/lib/utils'

type CustomerTotal = LegacyOpenItemCustomerTotals['items'][number]

/** One click from a customer to their items; the other filters stay. */
function CustomerItemsLink({ customer }: { customer: CustomerTotal }) {
  const { t } = useTranslation('finance')
  const [searchParams] = useSearchParams()
  if (!customer.customer_id) return <>{t('legacyOpenItems.noCustomer')}</>
  const params = new URLSearchParams(searchParams)
  params.delete('tab')
  params.delete('page')
  params.set('customerId', customer.customer_id)
  return (
    <Link to={{ search: params.toString() }} className='inline-flex min-h-11 items-center text-primary hover:underline'>
      {customer.customer_name}
    </Link>
  )
}

export function LegacyOpenItemCustomersList({ customers }: { customers: CustomerTotal[] }) {
  const { t } = useTranslation('finance')
  return (
    <>
      <div className='hidden md:block'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('legacyOpenItems.columns.customer')}</TableHead>
              <TableHead className='text-right'>{t('legacyOpenItems.columns.count')}</TableHead>
              <TableHead className='text-right'>{t('legacyOpenItems.columns.open')}</TableHead>
              <TableHead className='text-right'>{t('legacyOpenItems.overdue')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.map((customer) => (
              <TableRow key={customer.customer_id ?? 'none'} data-testid='legacy-open-item-customer-row'>
                <TableCell>
                  <CustomerItemsLink customer={customer} />
                </TableCell>
                <TableCell className='text-right'>{customer.count}</TableCell>
                <TableCell className='text-right font-medium'>{formatCurrency(customer.remaining_amount, 'EUR')}</TableCell>
                <TableCell className='text-right'>{formatCurrency(customer.overdue_amount, 'EUR')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className='space-y-3 md:hidden'>
        {customers.map((customer) => (
          <li key={customer.customer_id ?? 'none'} data-testid='legacy-open-item-customer-card'>
            <Card>
              <CardContent className='space-y-1 p-4'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='min-w-0 break-words font-medium'>
                    <CustomerItemsLink customer={customer} />
                  </span>
                  <span className='whitespace-nowrap font-semibold'>{formatCurrency(customer.remaining_amount, 'EUR')}</span>
                </div>
                <p className='text-sm text-muted-foreground'>
                  {t('legacyOpenItems.columns.count')}: {customer.count} · {t('legacyOpenItems.overdue')}:{' '}
                  {formatCurrency(customer.overdue_amount, 'EUR')}
                </p>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </>
  )
}
