import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useBrands } from '@/api/brands'
import { useOrderSetupMutations, type OrderFormat, type OrderSetting } from '@/api/order-files'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { OrderTypeRows } from './OrderTypeRows'
import { SelectField } from './SelectField'
import { settingBody, settingDraft, settingProblem, type SettingDraft } from './order-setting-draft'

/** The brands of this supplier; all brands when none are assigned. */
function useSettingBrands(vendor: Vendor) {
  const { data: brands = [] } = useBrands()
  return vendor.supportedBrands?.length ? vendor.supportedBrands : brands
}

/** What only order files use: the brand prefix a format may drop, and the manufacturer's short order numbers. */
function FileNumbering({ draft, onChange }: { draft: SettingDraft; onChange: (patch: Partial<SettingDraft>) => void }) {
  const { t } = useTranslation('finance')
  const field = (key: 'brandPrefix' | 'shortNumberFrom' | 'shortNumberTo', type: 'text' | 'number') => (
    <div className='space-y-1'>
      <Label htmlFor={`order-setting-${key}`}>{t(`orderSetup.${key}`)}</Label>
      <Input id={`order-setting-${key}`} type={type} className='min-h-11' maxLength={20} value={draft[key]} onChange={(event) => onChange({ [key]: event.target.value })} />
    </div>
  )
  return (
    <div className='space-y-2'>
      {field('brandPrefix', 'text')}
      <div className='grid grid-cols-2 gap-2'>
        {field('shortNumberFrom', 'number')}
        {field('shortNumberTo', 'number')}
      </div>
    </div>
  )
}

export function OrderSettingDialog({
  vendor,
  setting,
  formats,
  onClose,
}: {
  vendor: Vendor
  /** null: a new setting. */
  setting: OrderSetting | null
  formats: OrderFormat[]
  onClose: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const brands = useSettingBrands(vendor)
  const { saveSetting } = useOrderSetupMutations(vendor.id)
  const [draft, setDraft] = useState(() => settingDraft(setting))
  const set = (patch: Partial<SettingDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const problem = settingProblem(draft)
  const reason = problem ? t(`orderSetup.problems.${problem}`, { ns: 'finance' }) : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    try {
      await saveSetting.mutateAsync(settingBody(draft))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{setting ? t('orderSetup.editSetting', { ns: 'finance' }) : t('orderSetup.addSetting', { ns: 'finance' })}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className='space-y-4'>
          {setting ? (
            <p className='text-sm font-medium'>{setting.brandName ?? t('orderSetup.defaultSetting', { ns: 'finance' })}</p>
          ) : (
            <SelectField
              id='order-setting-brand'
              label={t('orderSetup.brand', { ns: 'finance' })}
              value={draft.brandId}
              options={[
                { value: '', label: t('orderSetup.defaultSetting', { ns: 'finance' }) },
                ...brands.map((brand) => ({ value: String(brand.id), label: brand.name })),
              ]}
              onChange={(brandId) => set({ brandId })}
            />
          )}
          <SelectField
            id='order-setting-method'
            label={t('orderSetup.method', { ns: 'finance' })}
            value={draft.method}
            options={(['EMAIL', 'FILE', 'PORTAL'] as const).map((value) => ({ value, label: t(`orderSetup.methods.${value}`, { ns: 'finance' }) }))}
            onChange={(method) => set({ method: method as SettingDraft['method'] })}
          />
          {draft.method === 'FILE' && (
            <SelectField
              id='order-setting-format'
              label={t('orderSetup.format', { ns: 'finance' })}
              value={draft.formatId}
              options={[
                { value: '', label: t('orderSetup.chooseFormat', { ns: 'finance' }) },
                ...formats.map((format) => ({ value: format.id, label: format.name })),
              ]}
              onChange={(formatId) => set({ formatId })}
            />
          )}
          <div className='space-y-1'>
            <Label htmlFor='order-setting-portal'>{t('orderSetup.portalUrl', { ns: 'finance' })}</Label>
            <Input id='order-setting-portal' type='url' className='min-h-11' placeholder='https://' value={draft.portalUrl} onChange={(event) => set({ portalUrl: event.target.value })} />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='order-setting-customer'>{t('orderSetup.customerNumber', { ns: 'finance' })}</Label>
            <Input id='order-setting-customer' className='min-h-11' maxLength={60} placeholder={vendor.own_customer_number ?? ''} value={draft.customerNumber} onChange={(event) => set({ customerNumber: event.target.value })} />
          </div>
          <OrderTypeRows rows={draft.orderTypes} formats={draft.method === 'FILE' ? formats : undefined} onChange={(orderTypes) => set({ orderTypes })} />
          {draft.method === 'FILE' && <FileNumbering draft={draft} onChange={set} />}
          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onClose}>
              {t('actions.cancel', { ns: 'finance' })}
            </Button>
            <div className='grid gap-1 sm:justify-items-end'>
              <Button type='submit' className='min-h-11' disabled={Boolean(problem) || saveSetting.isPending} aria-describedby={disabledReasonDescribedBy('order-setting-reason', reason)}>
                {t('orderSetup.save', { ns: 'finance' })}
              </Button>
              <DisabledReason id='order-setting-reason' reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
