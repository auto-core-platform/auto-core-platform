import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useLaborOperations } from '@/api/labor'
import type { PackageItemForm, PackageItemType } from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

export const PACKAGE_ITEM_GRID = 'grid grid-cols-2 gap-2 sm:grid-cols-[8rem_1fr_6rem_6rem_auto]'
const TYPES: readonly PackageItemType[] = ['LABOR', 'PART', 'TEXT']

/** Code or text search over the labor operations; picking a hit fills the exact code. */
function OperationSearchInput({ value, label, onChange }: { value: string; label: string; onChange: (code: string) => void }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = useState(false)
  const search = useDebouncedValue(value.trim(), 250)
  const hits = useLaborOperations({ search, categoryId: '', includeInactive: false, page: 1 }, open && search.length >= 2)
  const rows = (hits.data?.data ?? []).slice(0, 6)
  return (
    <div className="relative">
      <Input
        className="min-h-11"
        aria-label={label}
        placeholder={t('labor.packages.operationSearch')}
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => onChange(e.target.value)}
      />
      {open && search.length >= 2 && !hits.isLoading ? (
        <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md" role="listbox" aria-label={label}>
          {rows.length === 0 ? (
            <li className="p-2 text-sm text-muted-foreground" data-testid="package-operation-empty">
              {t('labor.packages.operationNoHits')}
            </li>
          ) : (
            rows.map((op) => (
              <li key={op.id} role="option" aria-selected={op.code === value}>
                <button type="button" className="min-h-11 w-full rounded px-2 text-left text-sm hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(op.code); setOpen(false) }}>
                  <span className="font-medium">{op.code}</span> · {op.description}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}

/** One position row of a package version, with an optional server error naming it. */
export function PackageItemRow({
  item,
  error,
  onChange,
  onRemove,
}: {
  item: PackageItemForm
  error?: string
  onChange: (patch: Partial<PackageItemForm>) => void
  onRemove: () => void
}) {
  const { t } = useTranslation('settings')
  const refLabel = item.type === 'PART' ? t('labor.packages.partSku') : t('labor.packages.operationCode')
  return (
    <div className="space-y-1" data-testid="package-item-row">
      <div className={`${PACKAGE_ITEM_GRID} rounded-md border p-2 ${error ? 'border-destructive' : ''}`}>
        <Select value={item.type} onValueChange={(value) => onChange({ type: value as PackageItemType })}>
          <SelectTrigger className="min-h-11" aria-label={t('labor.packages.itemType')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {t(`labor.packages.types.${type}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {item.type === 'LABOR' ? (
          <OperationSearchInput value={item.ref} label={refLabel} onChange={(ref) => onChange({ ref })} />
        ) : (
          <Input
            className="min-h-11"
            aria-label={item.type === 'TEXT' ? t('labor.packages.textLabel') : refLabel}
            aria-invalid={error ? true : undefined}
            placeholder={item.type === 'TEXT' ? t('labor.packages.textLabel') : refLabel}
            value={item.type === 'TEXT' ? item.description : item.ref}
            onChange={(e) => onChange(item.type === 'TEXT' ? { description: e.target.value } : { ref: e.target.value })}
          />
        )}
        <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.quantity')} disabled={item.type === 'TEXT'} value={item.quantity} onChange={(e) => onChange({ quantity: e.target.value })} />
        <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.unitPrice')} disabled={item.type === 'TEXT'} value={item.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} />
        <Button type="button" variant="outline" className="min-h-11" onClick={onRemove}>
          {t('labor.packages.removeItem')}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert" data-testid="package-item-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
