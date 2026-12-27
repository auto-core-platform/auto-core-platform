import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApproveSupplierReturn, type SupplierReturn } from '@/api/supplier-returns'
import { ReturnDialog, TextField } from './ReturnDialog'
import { quantityWithin } from './return-forms'

/** The supplier's approval number and what it approved per line, also only part of it. */
export function ApproveDialog({ record, onClose }: { record: SupplierReturn; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const approve = useApproveSupplierReturn(record.id)
  const [number, setNumber] = useState(record.approvalNumber ?? '')
  const [approved, setApproved] = useState<Record<string, string>>(
    () => Object.fromEntries(record.lines.map((line) => [line.id, String(line.approvedQuantity ?? line.quantity)])),
  )
  const values = record.lines.map((line) => ({ lineId: line.id, approvedQuantity: quantityWithin(approved[line.id] ?? '', line.quantity, true) }))
  const invalid = values.some((value) => value.approvedQuantity === null)
  return (
    <ReturnDialog
      title={t('supplierReturns.detail.approve')}
      submitLabel={t('supplierReturns.save')}
      reason={invalid ? t('supplierReturns.problems.quantity') : null}
      pending={approve.isPending}
      onSubmit={() => approve.mutateAsync({
        approvalNumber: number.trim() || undefined,
        lines: values.map((value) => ({ lineId: value.lineId, approvedQuantity: value.approvedQuantity! })),
      })}
      onClose={onClose}
    >
      <TextField id='approval-number' label={t('supplierReturns.approvalNumber')} value={number} onChange={setNumber} />
      {record.lines.map((line) => (
        <TextField
          key={line.id}
          id={`approved-${line.id}`}
          inputMode='decimal'
          label={t('supplierReturns.approve.quantityNamed', { item: line.description, max: line.quantity })}
          value={approved[line.id] ?? ''}
          onChange={(value) => setApproved((current) => ({ ...current, [line.id]: value }))}
        />
      ))}
    </ReturnDialog>
  )
}
