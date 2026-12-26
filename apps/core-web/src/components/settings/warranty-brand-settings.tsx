import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useDeleteWarrantyBrandSetting,
  useWarrantyBrandSettings,
  type WarrantyBrandSetting,
} from '@/api/warranty-brands'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { WarrantySettingDialog } from './warranty-setting-dialog'

/** AUT-4583: which claim fields each brand's manufacturer wants. A brand without a setting works as before. */
export function WarrantyBrandSettings({ canEdit }: { canEdit: boolean }) {
  return canEdit ? <WarrantyBrandList /> : null
}

function WarrantyBrandList() {
  const { t } = useTranslation('settings')
  const settings = useWarrantyBrandSettings()
  const remove = useDeleteWarrantyBrandSetting()
  const [editing, setEditing] = useState<{ setting: WarrantyBrandSetting | null } | null>(null)
  const rows = settings.data?.data ?? []

  const removeSetting = async (brandId: number) => {
    try {
      await remove.mutateAsync(brandId)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.warranty.removeFailed')))
    }
  }

  return (
    <div className="space-y-3" data-testid="warranty-brand-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.warranty.title')} />
        <InfoHint label={t('finance.warranty.title')}>{t('finance.warranty.info')}</InfoHint>
      </div>
      {settings.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('finance.warranty.loadFailed')}
        </p>
      )}
      {settings.data && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('finance.warranty.empty')}</p>
      )}
      {rows.length > 0 && (
        <ul className="divide-y rounded-md border">
          {rows.map((row) => (
            <li key={row.brandId} className="flex items-center gap-2 px-3 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">{row.brandName}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11"
                aria-label={t('finance.warranty.edit', { name: row.brandName })}
                onClick={() => setEditing({ setting: row })}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11"
                aria-label={t('finance.warranty.remove', { name: row.brandName })}
                disabled={remove.isPending}
                onClick={() => void removeSetting(row.brandId)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing({ setting: null })}>
        {t('finance.warranty.add')}
      </Button>
      {editing && <WarrantySettingDialog setting={editing.setting} onClose={() => setEditing(null)} />}
    </div>
  )
}
