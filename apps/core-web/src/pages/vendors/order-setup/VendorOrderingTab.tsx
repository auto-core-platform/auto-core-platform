import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Pencil, Trash2 } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { useOrderFormats, useOrderSettings, useOrderSetupMutations, type OrderFormat, type OrderSetting } from '@/api/order-files'
import type { Vendor } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { canSendPurchaseOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { OrderFormatDialog } from './OrderFormatDialog'
import { OrderSettingDialog } from './OrderSettingDialog'

const failed = (error: unknown) => toast.error(getErrorMessage(error))

function RowButtons({ name, editId, removeId, onEdit, onRemove }: {
  name: string
  editId: string
  removeId: string
  onEdit: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className='flex shrink-0 gap-1'>
      <Button variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-id={editId} aria-label={t('orderSetup.editNamed', { name })} onClick={onEdit}>
        <Pencil className='h-4 w-4' />
      </Button>
      <Button variant='ghost' size='icon' className='min-h-11 min-w-11' data-action-id={removeId} aria-label={t('orderSetup.removeNamed', { name })} onClick={onRemove}>
        <Trash2 className='h-4 w-4' />
      </Button>
    </div>
  )
}

function SettingList({ settings, formats, canEdit, onEdit, onRemove }: {
  settings: OrderSetting[]
  formats: OrderFormat[]
  canEdit: boolean
  onEdit: (setting: OrderSetting) => void
  onRemove: (setting: OrderSetting) => void
}) {
  const { t } = useTranslation('finance')
  if (settings.length === 0) return <p className='text-muted-foreground'>{t('orderSetup.noSettings')}</p>
  return (
    <ul className='divide-y'>
      {settings.map((setting) => {
        const name = setting.brandName ?? t('orderSetup.defaultSetting')
        const format = formats.find((entry) => entry.id === setting.formatId)
        return (
          <li key={setting.id} className='flex items-center justify-between gap-2 py-2' data-testid='order-setting'>
            <div className='min-w-0'>
              <div className='font-medium'>{name}</div>
              <div className='truncate text-muted-foreground'>
                {[t(`orderSetup.methods.${setting.method}`), format?.name, setting.customerNumber].filter(Boolean).join(' · ')}
              </div>
            </div>
            {canEdit && (
              <RowButtons name={name} editId={ENTITY_ACTION_IDS.vendorOrderSettingEdit} removeId={ENTITY_ACTION_IDS.vendorOrderSettingRemove} onEdit={() => onEdit(setting)} onRemove={() => onRemove(setting)} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** AUT-4579: per brand, how this supplier gets its orders, and the file formats (shared by all suppliers). */
export function VendorOrderingTab({ vendor }: { vendor: Vendor }) {
  const { t } = useTranslation('finance')
  const canEdit = canSendPurchaseOrder(useAccess())
  const { data: settings, isError } = useOrderSettings(vendor.id)
  const { data: formats = [] } = useOrderFormats()
  const { removeSetting, removeFormat } = useOrderSetupMutations(vendor.id)
  const [editedSetting, setEditedSetting] = useState<OrderSetting | null | undefined>(undefined)
  const [editedFormat, setEditedFormat] = useState<OrderFormat | null | undefined>(undefined)

  return (
    <div className='space-y-4 text-sm'>
      <Card>
        <CardHeader className='pb-3'>
          <div className='flex items-center gap-2'>
            <CardTitle className='text-base font-semibold'>{t('orderSetup.title')}</CardTitle>
            <InfoHint label={t('orderSetup.hintLabel')}>{t('orderSetup.ruleInfo')}</InfoHint>
          </div>
        </CardHeader>
        <CardContent className='space-y-2'>
          {isError ? (
            <p role='alert' className='text-destructive'>{t('orderSetup.loadFailed')}</p>
          ) : settings && (
            <SettingList settings={settings} formats={formats} canEdit={canEdit} onEdit={setEditedSetting} onRemove={(setting) => removeSetting.mutate(setting.id, { onError: failed })} />
          )}
          {canEdit && (
            <Button className='min-h-11' data-action-id={ENTITY_ACTION_IDS.vendorOrderSettingAdd} onClick={() => setEditedSetting(null)}>
              {t('orderSetup.addSetting')}
            </Button>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base font-semibold'>{t('orderSetup.formats')}</CardTitle>
        </CardHeader>
        <CardContent className='space-y-2'>
          {formats.length === 0 && <p className='text-muted-foreground'>{t('orderSetup.noFormats')}</p>}
          <ul className='divide-y'>
            {formats.map((format) => (
              <li key={format.id} className='flex items-center justify-between gap-2 py-2'>
                <span className='min-w-0 truncate font-medium'>{format.name}</span>
                {canEdit && (
                  <RowButtons name={format.name} editId={ENTITY_ACTION_IDS.vendorOrderFormatEdit} removeId={ENTITY_ACTION_IDS.vendorOrderFormatRemove} onEdit={() => setEditedFormat(format)} onRemove={() => removeFormat.mutate(format.id, { onError: failed })} />
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <Button variant='outline' className='min-h-11' data-action-id={ENTITY_ACTION_IDS.vendorOrderFormatAdd} onClick={() => setEditedFormat(null)}>
              {t('orderSetup.addFormat')}
            </Button>
          )}
        </CardContent>
      </Card>
      {editedSetting !== undefined && (
        <OrderSettingDialog vendor={vendor} setting={editedSetting} formats={formats} onClose={() => setEditedSetting(undefined)} />
      )}
      {editedFormat !== undefined && (
        <OrderFormatDialog vendorId={vendor.id} format={editedFormat} onClose={() => setEditedFormat(undefined)} />
      )}
    </div>
  )
}
