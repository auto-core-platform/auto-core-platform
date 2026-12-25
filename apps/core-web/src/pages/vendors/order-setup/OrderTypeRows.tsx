import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type OrderTypeDraft = { name: string; code: string }

/** Order types of this brand with the code its portal expects. Empty at the start. */
export function OrderTypeRows({ rows, onChange }: { rows: OrderTypeDraft[]; onChange: (rows: OrderTypeDraft[]) => void }) {
  const { t } = useTranslation('finance')
  const patch = (index: number, change: Partial<OrderTypeDraft>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)))
  return (
    <fieldset className='space-y-2'>
      <legend className='text-sm font-medium'>{t('orderSetup.orderTypes')}</legend>
      {rows.map((row, index) => (
        <div key={index} className='flex gap-2'>
          <Input aria-label={t('orderSetup.typeName', { number: index + 1 })} placeholder={t('orderSetup.typeNamePlaceholder')} className='min-h-11' value={row.name} onChange={(event) => patch(index, { name: event.target.value })} />
          <Input aria-label={t('orderSetup.typeCode', { number: index + 1 })} placeholder={t('orderSetup.typeCodePlaceholder')} className='min-h-11 w-28' value={row.code} onChange={(event) => patch(index, { code: event.target.value })} />
          <Button type='button' variant='ghost' size='icon' className='min-h-11 min-w-11 shrink-0' data-action-exempt='ui-state' aria-label={t('orderSetup.removeType', { number: index + 1 })} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            <X className='h-4 w-4' />
          </Button>
        </div>
      ))}
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => onChange([...rows, { name: '', code: '' }])}>
        {t('orderSetup.addType')}
      </Button>
    </fieldset>
  )
}
