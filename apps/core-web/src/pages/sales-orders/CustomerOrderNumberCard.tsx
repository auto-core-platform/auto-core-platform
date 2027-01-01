import { useTranslation } from 'react-i18next'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

/** AUT-4910 "Bestellnummer des Kunden"; nothing where there is no number and nobody may add one. */
export function CustomerOrderNumberCard({
  value,
  readOnly,
  onSave,
}: {
  value: string | null | undefined
  readOnly: boolean
  onSave: (next: string) => Promise<void>
}) {
  const { t } = useTranslation('sales')
  if (!value && readOnly) return null
  return (
    <Card data-testid="customer-order-number">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.customerNumber.label')}</CardTitle>
      </CardHeader>
      <CardContent className="break-words px-4 pb-3 text-sm">
        <InlineEdit
          value={value ?? ''}
          onSave={onSave}
          maxLength={100}
          readOnly={readOnly}
          emptyText={t('orders.customerNumber.empty')}
          ariaLabel={t('orders.customerNumber.label')}
        />
      </CardContent>
    </Card>
  )
}
