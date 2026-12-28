import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { SalesOrderItem } from '@/api/types'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { ENTITY_ACTION_IDS, findEntityActionById } from '@/features/actions/entity-action'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'
import { useReleaseEntry } from './sales-order-line-cells'
import type { SalesOrderForm } from './sales-order-form'
import { menuEntry, SalesOrderMoreMenu } from './SalesOrderMoreMenu'
import type { SalesOrderLineRemoval } from './useSalesOrderLineActions'

/** Height of a field in the line; 44 px on touch. */
export const LINE_MENU_TRIGGER =
  'min-h-11 min-w-11 text-muted-foreground line-table:pointer-fine:size-8 line-table:pointer-fine:min-h-8 line-table:pointer-fine:min-w-8'

function TaxChoice({ form, index, rates }: { form: UseFormReturn<SalesOrderForm>; index: number; rates: readonly number[] }) {
  const { t } = useTranslation('sales')
  const rate = form.watch(`items.${index}.tax_rate`)
  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">{t('orders.create.columns.tax')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={rate === undefined ? '' : String(Number(rate))}
        onValueChange={(value) => form.setValue(`items.${index}.tax_rate`, Number(value), { shouldDirty: true })}
      >
        {rates.map((option) => (
          <DropdownMenuRadioItem key={option} value={String(option)} className="min-h-9 pointer-coarse:min-h-11">
            {option} %
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  )
}

/** "⋯" of an editable line: its VAT rate, putting parts back, removing it (AUT-4741). */
export function SalesOrderLineMenu({
  form,
  index,
  label,
  removal,
  rates,
  item,
  onReleaseLine,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  /** Names the line for assistive tech. */
  label: string
  removal: SalesOrderLineRemoval & { lineKey: string }
  rates: readonly number[]
  item?: SalesOrderItem
  onReleaseLine?: (itemId: string) => void
}) {
  const { t } = useTranslation('sales')
  const { definitions, record, context, access, lineKey } = removal
  const remove = findEntityActionById(definitions, lineRemoveChildId(ENTITY_ACTION_IDS.salesOrderRemoveLine, lineKey), record, context)
  const release = useReleaseEntry(item, onReleaseLine)
  return (
    <SalesOrderMoreMenu
      label={t('orders.detail.lineMenu', { label })}
      triggerClassName={LINE_MENU_TRIGGER}
      entries={[
        ...release,
        ...(remove
          ? menuEntry(remove, record, context, access, { danger: true }).map((entry) => ({ ...entry, label: t('orders.create.removeLineAction') }))
          : []),
      ]}
    >
      {rates.length > 0 ? <TaxChoice form={form} index={index} rates={rates} /> : null}
    </SalesOrderMoreMenu>
  )
}
