import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { usePreviewPartsPrice } from '@/api/parts-pricing'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'

/** Tries a saved group against one part, so a rule can be checked before it reaches a customer. */
export function PreviewBox({ groupId }: { groupId: string }) {
  const { t } = useTranslation('settings')
  const preview = usePreviewPartsPrice()
  const [sku, setSku] = React.useState('')
  const result = preview.data
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="parts-price-preview">
      <Label htmlFor="parts-price-preview-sku">{t('partsPricing.preview.sku')}</Label>
      <div className="flex gap-2">
        <Input id="parts-price-preview-sku" value={sku} className="h-11 sm:h-9" onChange={(event) => setSku(event.target.value)} />
        <Button
          type="button"
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={!sku.trim() || preview.isPending}
          onClick={() => preview.mutate({ group_id: groupId, sku })}
        >
          {t('partsPricing.preview.run')}
        </Button>
      </div>
      {preview.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(preview.error, t('partsPricing.preview.failed'))}
        </p>
      ) : null}
      {result ? (
        <div role="status" className="space-y-1 text-sm">
          <p>
            {t('partsPricing.preview.result', {
              price: formatCurrency(Number(result.unit_price)),
              discount: Number(result.discount_percent),
              rule: result.rule_name ?? t('partsPricing.preview.commonPrice'),
            })}
          </p>
          {result.below_cost ? <p className="text-destructive">{t('partsPricing.preview.belowCost')}</p> : null}
          {result.no_price ? <p className="text-destructive">{t('partsPricing.preview.noPrice')}</p> : null}
          {result.skipped.map((skipped) => (
            <p key={skipped.rule_name} className="text-muted-foreground">
              {t(`partsPricing.preview.skipped.${skipped.reason}`, { rule: skipped.rule_name })}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
