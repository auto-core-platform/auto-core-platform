import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCloseSupplierReturnLine, useResolveSupplierReturn, type SupplierReturnLine } from '@/api/supplier-returns'
import { SelectField } from '@/pages/vendors/order-setup/SelectField'
import { ReturnDialog, TextField } from './ReturnDialog'
import { quantityWithin } from './return-forms'

type Pool = 'HELD' | 'SHIPPED'

/** The supplier takes less than asked, or nothing: back into stock or scrapped, with the reason. */
export function ResolveDialog({ returnId, line, onClose }: { returnId: string; line: SupplierReturnLine; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const resolve = useResolveSupplierReturn(returnId)
  const available: Record<Pool, number> = { HELD: line.heldQuantity, SHIPPED: line.openShippedQuantity }
  const pools = (['SHIPPED', 'HELD'] as const).filter((pool) => available[pool] > 0)
  const [pool, setPool] = useState<Pool>(pools[0] ?? 'HELD')
  const dispositions = line.restockable ? (['RESTOCK', 'SCRAP'] as const) : (['SCRAP'] as const)
  const [disposition, setDisposition] = useState<'RESTOCK' | 'SCRAP'>(dispositions[0])
  const [quantity, setQuantity] = useState(String(available[pool]))
  const [reason, setReason] = useState('')
  const units = quantityWithin(quantity, available[pool])
  const problem = units === null ? 'quantity' : !reason.trim() ? 'reason' : null
  return (
    <ReturnDialog
      title={line.description}
      submitLabel={t(disposition === 'RESTOCK' ? 'supplierReturns.resolve.restock' : 'supplierReturns.resolve.scrap')}
      reason={problem ? t(`supplierReturns.problems.${problem}`) : null}
      pending={resolve.isPending}
      onSubmit={() => resolve.mutateAsync({ lineId: line.id, pool, disposition, quantity: units!, reason: reason.trim() })}
      onClose={onClose}
    >
      {pools.length > 1 && (
        <SelectField
          id='resolve-pool'
          label={t('supplierReturns.resolve.where')}
          value={pool}
          options={pools.map((value) => ({ value, label: t(`supplierReturns.resolve.pool.${value}`) }))}
          onChange={(value) => {
            setPool(value as Pool)
            setQuantity(String(available[value as Pool]))
          }}
        />
      )}
      <SelectField
        id='resolve-disposition'
        label={t('supplierReturns.resolve.what')}
        value={disposition}
        options={dispositions.map((value) => ({ value, label: t(`supplierReturns.resolve.disposition.${value}`) }))}
        onChange={(value) => setDisposition(value as 'RESTOCK' | 'SCRAP')}
      />
      <TextField id='resolve-quantity' inputMode='decimal' required label={t('supplierReturns.quantity')} value={quantity} onChange={setQuantity} />
      <TextField id='resolve-reason' required label={t('supplierReturns.reason')} value={reason} onChange={setReason} />
    </ReturnDialog>
  )
}

/** Settled without a credit note, e.g. a replacement delivery. */
export function CloseLineDialog({ returnId, line, onClose }: { returnId: string; line: SupplierReturnLine; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const close = useCloseSupplierReturnLine(returnId)
  const [reason, setReason] = useState('')
  return (
    <ReturnDialog
      title={t('supplierReturns.detail.closeLine')}
      submitLabel={t('supplierReturns.save')}
      reason={reason.trim() ? null : t('supplierReturns.problems.reason')}
      pending={close.isPending}
      onSubmit={() => close.mutateAsync({ lineId: line.id, reason: reason.trim() })}
      onClose={onClose}
    >
      <TextField id='close-reason' required label={t('supplierReturns.reason')} value={reason} onChange={setReason} />
    </ReturnDialog>
  )
}
