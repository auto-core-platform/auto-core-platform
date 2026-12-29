import { useTranslation } from 'react-i18next'
import type { PurchaseOrder } from '@/api/types'
import { useOrderFiles, useSetOrderType, type OrderFiles } from '@/api/order-files'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { mobileFieldTextClass } from '@/lib/mobile-field-text'
import { Label } from '@/components/ui/label'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { OrderFileRow } from './OrderFileRow'
import type { OrderFileAction } from '@/features/actions/order-file-actions'
import { useOrderFilePalette } from './use-order-file-palette'

function OrderTypeSelect({ orderId, overview }: { orderId: string; overview: OrderFiles }) {
  const { t } = useTranslation('finance')
  const setOrderType = useSetOrderType(orderId)
  const onError = (error: unknown) => toast.error(getErrorMessage(error))
  if (overview.orderTypes.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor="po-order-type">{t('orderFiles.orderType')}</Label>
      <select
        id="po-order-type"
        className={`min-h-11 rounded-md border bg-background px-3 ${mobileFieldTextClass}`}
        value={overview.orderType ?? ''}
        disabled={setOrderType.isPending}
        onChange={(event) => setOrderType.mutate({ orderType: event.target.value || null }, { onError })}
      >
        <option value="">{t('orderFiles.noOrderType')}</option>
        {overview.orderTypes.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Whether the supplier may deliver later; asked only when a file of the order says so. */
function BackOrderCheckbox({ orderId, overview }: { orderId: string; overview: OrderFiles }) {
  const { t } = useTranslation('finance')
  const setOptions = useSetOrderType(orderId)
  if (!overview.asksBackOrder) return null
  return (
    <label className="flex min-h-11 items-center gap-2">
      <input
        type="checkbox"
        checked={overview.backOrderAllowed}
        disabled={setOptions.isPending}
        onChange={(event) =>
          setOptions.mutate(
            { backOrderAllowed: event.target.checked },
            { onError: (error) => toast.error(getErrorMessage(error)) },
          )
        }
      />
      {t('orderFiles.backOrderAllowed')}
    </label>
  )
}

/** AUT-4579: one row per supplier setting; hidden for suppliers who order by e-mail as before. */
export function OrderFilesCard({
  po,
  beforeAction,
  onActions,
}: {
  po: PurchaseOrder
  /** Saves a pending quantity edit; `false` keeps the file from being built on stale lines. */
  beforeAction: () => Promise<boolean> | undefined
  /** The steps of all files, for the menus of the page. Keep the function stable. */
  onActions?: (actions: OrderFileAction[]) => void
}) {
  const { t } = useTranslation('finance')
  const register = useOrderFilePalette(po.id, onActions)
  const { data: overview } = useOrderFiles(po.id)
  if (!overview || po.status === 'CANCELLED') return null
  if (!overview.perFile && overview.missingBrands.length === 0) return null

  return (
    <Card data-testid="po-order-files">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-base font-semibold">{t('orderFiles.title')}</CardTitle>
          <InfoHint label={t('orderFiles.hintLabel')}>{t('orderFiles.ruleInfo')}</InfoHint>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {overview.notAtSupplier && (
          <p role="alert" className="font-medium text-destructive">
            {t('orderFiles.notAtSupplier')}
          </p>
        )}
        {overview.missingBrands.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center gap-x-3 text-destructive">
            <p>
              {t('orderFiles.missingSetting', {
                brands: overview.missingBrands.map((name) => name || t('orderFiles.noBrand')).join(', '),
              })}
            </p>
            <Link to={`/vendors/${po.vendor_id}?tab=ordering`} className="inline-flex min-h-11 items-center underline">
              {t('orderFiles.openSetup')}
            </Link>
          </div>
        )}
        <OrderTypeSelect orderId={po.id} overview={overview} />
        <BackOrderCheckbox orderId={po.id} overview={overview} />
        <ul className="divide-y">
          {overview.files.map((file) => (
            <OrderFileRow key={file.settingId} po={po} file={file} beforeAction={beforeAction} register={register} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
