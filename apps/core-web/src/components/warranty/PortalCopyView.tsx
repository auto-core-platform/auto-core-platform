import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { WarrantyClaimFields } from '@/api/warranty-brands'
import { Button } from '@/components/ui/button'
import { useWarrantyFieldName } from './use-field-name'

/** Every field of the claim in the order of the manufacturer's portal, each with one copy button. */
export function PortalCopyView({ values }: { values: WarrantyClaimFields['values'] }) {
  const { t } = useTranslation('workshop')
  const fieldName = useWarrantyFieldName()
  const copy = async (value: string, name: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t('warranty.brand.copied', { name }))
    } catch {
      toast.error(t('warranty.brand.copyFailed'))
    }
  }
  return (
    <section aria-labelledby="warranty-portal-heading" className="space-y-1.5">
      <h4 id="warranty-portal-heading" className="text-sm font-medium">
        {t('warranty.brand.portalHeading')}
      </h4>
      <ol className="divide-y rounded-md border">
        {values.map(({ key, value }) => (
          <li key={key} className="flex items-center gap-2 px-3 py-1">
            <div className="min-w-0 flex-1 text-sm">
              <span className="block text-muted-foreground">{fieldName(key)}</span>
              <span className="block break-words font-medium">{value || '–'}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0"
              disabled={!value}
              aria-label={t('warranty.brand.copy', { name: fieldName(key) })}
              onClick={() => void copy(value, fieldName(key))}
            >
              <Copy className="h-4 w-4" aria-hidden />
            </Button>
          </li>
        ))}
      </ol>
    </section>
  )
}
