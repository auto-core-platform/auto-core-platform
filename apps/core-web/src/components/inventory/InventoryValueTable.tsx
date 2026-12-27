import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InventoryValueReport } from '@/api/inventory-value'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatQuantityLocalized } from '@/lib/format/display'

const PAGE_SIZE = 100

/** Renders the rows page by page; sum and CSV cover all of them. */
export function InventoryValueTable({ rows }: { rows: InventoryValueReport['rows'] }) {
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const [visible, setVisible] = useState(PAGE_SIZE)
  const quantity = (value: string) => formatQuantityLocalized(value, i18n.language)
  if (rows.length === 0) {
    return <p className='py-6 text-center text-sm text-muted-foreground'>{t('value.empty')}</p>
  }
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className='px-1 sm:px-2'>{t('value.columns.item')}</TableHead>
            <TableHead className='px-1 text-right sm:px-2'>{t('value.columns.quantity')}</TableHead>
            <TableHead className='px-1 text-right sm:px-2'>{t('value.columns.averageUnitCost')}</TableHead>
            <TableHead className='px-1 text-right sm:px-2'>{t('value.columns.value')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, visible).map((row) => (
            <TableRow key={row.itemId}>
              <TableCell className='max-w-0 w-full px-1 sm:px-2'>
                <span className='block break-words'>{row.name}</span>
                <span className='block break-all text-xs text-muted-foreground'>{row.sku}</span>
                {row.stockQuantity !== row.quantity ? (
                  <span className='block text-xs text-muted-foreground'>
                    {t('value.stockDiffers', { quantity: quantity(row.stockQuantity) })}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className='px-1 text-right tabular-nums sm:px-2'>{quantity(row.quantity)}</TableCell>
              <TableCell className='whitespace-nowrap px-1 text-right tabular-nums sm:px-2'>
                {row.averageUnitCost === null ? t('value.noPrice') : formatCurrency(row.averageUnitCost, 'EUR', { maximumFractionDigits: 4 })}
              </TableCell>
              <TableCell className='whitespace-nowrap px-1 text-right tabular-nums sm:px-2'>
                {row.value === null ? '–' : formatCurrency(row.value)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > visible ? (
        <Button variant='outline' className='min-h-11 w-full' data-action-exempt='ui-state' onClick={() => setVisible(visible + PAGE_SIZE)}>
          {t('common:dataTable.infinite.loadMore')}
        </Button>
      ) : null}
    </>
  )
}
