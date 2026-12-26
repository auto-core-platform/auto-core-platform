import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOrderPreviewSources, useOrderSetupMutations, type OrderFileSpec } from '@/api/order-files'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { SelectField } from './SelectField'

/** The file a real order of this supplier would give, before the format is saved. */
export function OrderFormatPreview({ vendorId, spec }: { vendorId: string; spec: OrderFileSpec }) {
  const { t } = useTranslation('finance')
  const { data: orders = [] } = useOrderPreviewSources(vendorId)
  const { previewFormat } = useOrderSetupMutations(vendorId)
  const [selected, setSelected] = useState('')
  const orderId = selected || orders[0]?.id

  if (orders.length === 0) return <p className='text-sm text-muted-foreground'>{t('orderSetup.noPreviewOrder')}</p>
  return (
    <div className='space-y-2'>
      <div className='flex flex-wrap items-end gap-2'>
        <SelectField
          id='order-preview-order'
          label={t('orderSetup.previewOrder')}
          value={orderId ?? ''}
          options={orders.map((order) => ({ value: order.id, label: order.orderNumber }))}
          onChange={setSelected}
        />
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => previewFormat.mutate({ spec, purchaseOrderId: orderId! })}>
          {t('orderSetup.preview')}
        </Button>
      </div>
      {previewFormat.isError && <p role='alert' className='text-sm text-destructive'>{getErrorMessage(previewFormat.error)}</p>}
      {previewFormat.data && (
        <>
          <pre className='max-h-48 overflow-auto rounded-md border bg-muted p-2 text-xs' data-testid='order-preview'>{previewFormat.data.content}</pre>
          <ul className='text-sm text-destructive'>
            {previewFormat.data.issues.map((issue) => (
              <li key={`${issue.line}-${issue.field}`}>
                {t('orderFiles.issueLine', {
                  line: issue.line,
                  field: t(`orderSetup.fields.${issue.field}`),
                  problem: t(`orderFiles.issues.${issue.code}` as 'orderFiles.issues.TOO_LONG'),
                })}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
