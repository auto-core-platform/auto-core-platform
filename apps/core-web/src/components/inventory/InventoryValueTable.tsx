import { useTranslation } from 'react-i18next'
import type { InventoryValueReport } from '@/api/inventory-value'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatQuantityLocalized } from '@/lib/format/display'

export function InventoryValueTable({ rows }: { rows: InventoryValueReport['rows'] }) {
  const { t, i18n } = useTranslation('inventory')
  const quantity = (value: string) => formatQuantityLocalized(value, i18n.language)
  if (rows.length === 0) {
    return <p className='py-6 text-center text-sm text-muted-foreground'>{t('value.empty')}</p>
  }
  return (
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
        {rows.map((row) => (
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
  )
}
