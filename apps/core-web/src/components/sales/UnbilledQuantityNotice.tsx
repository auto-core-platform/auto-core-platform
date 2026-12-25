import { useTranslation } from 'react-i18next'

import { formatQuantityLocalized } from '@/lib/format'
import type { UnbilledLine } from '@/lib/invoice-unbilled-lines'

/** AUT-4437: what the sales order asks for and this invoice does not bill. */
export function UnbilledQuantityNotice({ lines }: { lines: UnbilledLine[] }) {
  const { t, i18n } = useTranslation('sales')
  const quantity = (value: string) => formatQuantityLocalized(value, i18n.language)

  return (
    <div role="alert" className="space-y-1 rounded-md border border-destructive/50 p-3 text-left text-sm">
      <p className="font-medium text-destructive">{t('invoiceEditor.finalizeDialog.unbilled.title')}</p>
      <ul className="max-h-40 space-y-1 overflow-y-auto">
        {lines.map((line, index) => (
          <li key={index} className="break-words">
            {t('invoiceEditor.finalizeDialog.unbilled.line', {
              name: line.itemNo ? `${line.itemNo} · ${line.description}` : line.description,
              missing: quantity(line.missing),
              ordered: quantity(line.ordered),
            })}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">{t('invoiceEditor.finalizeDialog.unbilled.hint')}</p>
    </div>
  )
}
