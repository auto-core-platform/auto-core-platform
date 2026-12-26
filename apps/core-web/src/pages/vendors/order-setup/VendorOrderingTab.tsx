import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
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
import {
  createOrderSetupRowActions,
  setOrderSetupPaletteActions,
  type OrderSetupHandlers,
} from '@/features/actions/order-file-actions'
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

const NO_FORMATS: OrderFormat[] = []

/** `undefined`: closed, `null`: a new one. `?add=` in the address opens a new one (from Cmd+K). */
function useSetupDialogs() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [setting, setSetting] = useState<OrderSetting | null | undefined>(undefined)
  const [format, setFormat] = useState<OrderFormat | null | undefined>(undefined)
  const add = searchParams.get('add')
  const clearAdd = () => {
    if (!add) return
    const next = new URLSearchParams(searchParams)
    next.delete('add')
    setSearchParams(next, { replace: true })
  }
  return {
    editedSetting: add === 'setting' ? null : setting,
    editedFormat: add === 'format' ? null : format,
    setEditedSetting: (value: OrderSetting | null | undefined) => {
      clearAdd()
      setSetting(value)
    },
    setEditedFormat: (value: OrderFormat | null | undefined) => {
      clearAdd()
      setFormat(value)
    },
  }
}

/** Hands edit and delete of the listed rows to Cmd+K while the tab is open. */
function useOrderSetupPalette(
  vendorId: string,
  settings: OrderSetting[] | undefined,
  formats: OrderFormat[],
  handlers: OrderSetupHandlers,
) {
  const { t } = useTranslation('finance')
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })
  useEffect(() => {
    const rows = {
      settings: (settings ?? []).map((entry) => ({ id: entry.id, name: entry.brandName ?? t('orderSetup.defaultSetting') })),
      formats,
    }
    const actions = createOrderSetupRowActions(t, rows, {
      editSetting: (id) => latest.current.editSetting(id),
      removeSetting: (id) => latest.current.removeSetting(id),
      editFormat: (id) => latest.current.editFormat(id),
      removeFormat: (id) => latest.current.removeFormat(id),
    })
    setOrderSetupPaletteActions({ vendorId, actions })
    return () => setOrderSetupPaletteActions(null)
  }, [t, vendorId, settings, formats])
}

/** AUT-4579: per brand, how this supplier gets its orders, and the file formats (shared by all suppliers). */
export function VendorOrderingTab({ vendor }: { vendor: Vendor }) {
  const { t } = useTranslation('finance')
  const canEdit = canSendPurchaseOrder(useAccess())
  const { data: settings, isError } = useOrderSettings(vendor.id)
  const { data: formats = NO_FORMATS } = useOrderFormats()
  const { removeSetting, removeFormat } = useOrderSetupMutations(vendor.id)
  const { editedSetting, setEditedSetting, editedFormat, setEditedFormat } = useSetupDialogs()
  useOrderSetupPalette(vendor.id, settings, formats, {
    editSetting: (id) => setEditedSetting(settings?.find((entry) => entry.id === id)),
    removeSetting: (id) => removeSetting.mutate(id, { onError: failed }),
    editFormat: (id) => setEditedFormat(formats.find((entry) => entry.id === id)),
    removeFormat: (id) => removeFormat.mutate(id, { onError: failed }),
  })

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
