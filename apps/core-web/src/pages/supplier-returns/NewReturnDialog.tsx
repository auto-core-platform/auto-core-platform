import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useInventory } from '@/api/inventory'
import { useCreateSupplierReturn } from '@/api/supplier-returns'
import { useVendors } from '@/api/vendors'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { SelectField } from '@/pages/vendors/order-setup/SelectField'
import { ReturnDialog, TextField } from './ReturnDialog'
import { emptyNewReturn, newReturnBody, newReturnProblem, type NewReturnDraft } from './new-return-draft'

const REASONS = ['NOT_NEEDED', 'DEFECT', 'DAMAGED', 'WRONG_PART', 'SURPLUS'] as const

/** Picks the part among the supplier's stocked parts. */
function PartPicker({ draft, set }: { draft: NewReturnDraft; set: (patch: Partial<NewReturnDraft>) => void }) {
  const { t } = useTranslation('finance')
  const search = useDebouncedValue(draft.search.trim(), 300)
  const parts = useInventory({ search, vendorId: draft.vendorId, pageSize: 20 }, { enabled: Boolean(draft.vendorId) && search.length >= 2 })
  return (
    <>
      <TextField id='new-return-search' label={t('supplierReturns.create.search')} value={draft.search} onChange={(value) => set({ search: value, itemId: '' })} />
      <SelectField
        id='new-return-part'
        label={t('supplierReturns.create.part')}
        value={draft.itemId}
        options={[
          { value: '', label: t('supplierReturns.create.choosePart') },
          ...(parts.data?.data ?? []).map((part) => ({ value: part.id, label: `${part.sku} · ${part.name}` })),
        ]}
        onChange={(itemId) => set({ itemId })}
      />
      {parts.data?.data.length === 0 && <p className='text-sm text-muted-foreground'>{t('supplierReturns.create.noPart')}</p>}
    </>
  )
}

/** A return started from stock or for a part that failed after it was fitted. */
export function NewReturnDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const create = useCreateSupplierReturn()
  const vendors = useVendors()
  const [draft, setDraft] = useState(emptyNewReturn)
  const set = (patch: Partial<NewReturnDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const problem = newReturnProblem(draft)
  const fitted = draft.source === 'AFTER_INSTALLATION'
  return (
    <ReturnDialog
      title={t('supplierReturns.list.create')}
      submitLabel={t('supplierReturns.create.submit')}
      reason={problem ? t(`supplierReturns.problems.${problem}`) : null}
      pending={create.isPending}
      onSubmit={async () => {
        const created = await create.mutateAsync(newReturnBody(draft))
        navigate(`/supplier-returns/${created.id}`)
      }}
      onClose={onClose}
    >
      <SelectField
        id='new-return-vendor'
        label={t('supplierReturns.vendor')}
        value={draft.vendorId}
        options={[
          { value: '', label: t('supplierReturns.create.chooseVendor') },
          ...(vendors.data?.data ?? []).map((vendor) => ({ value: vendor.id, label: vendor.name })),
        ]}
        onChange={(vendorId) => set({ vendorId, itemId: '' })}
      />
      <SelectField
        id='new-return-source'
        label={t('supplierReturns.create.source')}
        value={draft.source}
        options={(['STOCK', 'AFTER_INSTALLATION'] as const).map((value) => ({ value, label: t(`supplierReturns.sources.${value}`) }))}
        onChange={(source) => set({ source: source as NewReturnDraft['source'], reason: source === 'STOCK' ? 'NOT_NEEDED' : 'DEFECT' })}
      />
      <PartPicker draft={draft} set={set} />
      {fitted && !draft.itemId && (
        <>
          <TextField id='new-return-number' label={t('supplierReturns.receive.partNumber')} value={draft.partNumber} onChange={(partNumber) => set({ partNumber })} />
          <TextField id='new-return-description' label={t('supplierReturns.receive.partText')} value={draft.description} onChange={(description) => set({ description })} />
        </>
      )}
      {fitted && (
        <TextField id='new-return-order' label={t('supplierReturns.create.workshopOrder')} value={draft.workshopOrderNumber} onChange={(workshopOrderNumber) => set({ workshopOrderNumber })} />
      )}
      <SelectField
        id='new-return-reason'
        label={t('supplierReturns.reason')}
        value={draft.reason}
        options={REASONS.map((value) => ({ value, label: t(`supplierReturns.reasons.${value}`) }))}
        onChange={(reason) => set({ reason: reason as NewReturnDraft['reason'] })}
      />
      <TextField id='new-return-quantity' inputMode='decimal' required label={t('supplierReturns.quantity')} value={draft.quantity} onChange={(quantity) => set({ quantity })} />
    </ReturnDialog>
  )
}
