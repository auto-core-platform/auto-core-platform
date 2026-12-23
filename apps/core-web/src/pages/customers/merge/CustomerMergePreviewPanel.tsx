import { useTranslation } from 'react-i18next'

import type { CustomerMergeFieldSources, CustomerMergePreview } from '@/api/customer-merge'
import { describeMergeField, differingMergeFields } from './customer-merge-view'

type CustomerMergePreviewPanelProps = {
  preview: CustomerMergePreview
  fieldSources: CustomerMergeFieldSources
  onChange: (fieldSources: CustomerMergeFieldSources) => void
}

const SIDES = ['source', 'target'] as const
const COUNTS = ['vehicles', 'workshopOrders', 'salesOrders', 'invoices', 'legacyDocuments', 'tyreSets', 'notes'] as const

/** Master data side by side, then what each record holds and what the target holds afterwards. */
export function CustomerMergePreviewPanel({ preview, fieldSources, onChange }: CustomerMergePreviewPanelProps) {
  const { t } = useTranslation('customers')
  const sideLabel = { source: t('merge.thisRecord'), target: t('merge.targetRecord') }
  const formatDays = (days: unknown) => (days === null || days === undefined ? '' : t('merge.days', { count: Number(days) }))

  return (
    <div className='space-y-4'>
      {differingMergeFields(preview).map((group) => (
        <fieldset key={group} className='space-y-1'>
          <legend className='text-sm font-medium'>{t(`merge.groups.${group}`)}</legend>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
            {SIDES.map((side) => (
              <label key={side} className='flex min-h-11 cursor-pointer items-center gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary'>
                <input
                  type='radio'
                  name={`merge-${group}`}
                  checked={(fieldSources[group] ?? preview.defaultFieldSources[group]) === side}
                  onChange={() => onChange({ ...fieldSources, [group]: side })}
                />
                <span className='min-w-0 break-words'>
                  <span className='block text-xs text-muted-foreground'>{sideLabel[side]}</span>
                  {describeMergeField(preview[side].customer, group, formatDays) || t('merge.empty')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <table className='w-full text-sm' data-testid='customer-merge-counts'>
        <thead>
          <tr className='text-left text-xs text-muted-foreground'>
            <th className='py-1 font-medium'>{t('merge.records')}</th>
            <th className='py-1 text-right font-medium'>{sideLabel.source}</th>
            <th className='py-1 text-right font-medium'>{sideLabel.target}</th>
            <th className='py-1 text-right font-medium'>{t('merge.after')}</th>
          </tr>
        </thead>
        <tbody>
          {COUNTS.map((key) => (
            <tr key={key} className='border-t'>
              <th className='py-1 text-left font-normal'>{t(`merge.counts.${key}`)}</th>
              <td className='py-1 text-right tabular-nums'>{preview.source.counts[key]}</td>
              <td className='py-1 text-right tabular-nums'>{preview.target.counts[key]}</td>
              <td className='py-1 text-right font-medium tabular-nums'>
                {preview.source.counts[key] + preview.target.counts[key]}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
