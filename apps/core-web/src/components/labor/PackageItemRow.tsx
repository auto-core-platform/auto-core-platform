import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useLaborOperations } from '@/api/labor'
import type { PackageItemForm, PackageItemType } from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

export const PACKAGE_ITEM_GRID = 'grid grid-cols-2 gap-2 sm:grid-cols-[8rem_1fr_6rem_6rem_auto]'
const TYPES: readonly PackageItemType[] = ['LABOR', 'PART', 'TEXT']

type OperationHit = { id: string; code: string; description: string; hourlyRate: number; fixedPriceNet?: number | null }

function OperationHitList({ id, rows, value, onPick }: { id: string; rows: OperationHit[]; value: string; onPick: (op: OperationHit) => void }) {
  const { t } = useTranslation('settings')
  return (
    <ul id={id} className="mt-1 w-full rounded-md border bg-popover p-1 shadow-md" role="listbox" aria-label={t('labor.packages.operationHits')}>
      {rows.length === 0 ? (
        <li className="p-2 text-sm text-muted-foreground" data-testid="package-operation-empty">
          {t('labor.packages.operationNoHits')}
        </li>
      ) : (
        rows.map((op) => (
          <li key={op.id} role="option" aria-selected={op.code === value}>
            <button type="button" className="min-h-11 w-full rounded px-2 text-left text-sm hover:bg-accent" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(op)}>
              <span className="font-medium">{op.code}</span> · <span className="break-words">{op.description}</span>
            </button>
          </li>
        ))
      )}
    </ul>
  )
}

/** Code or text search over the labor operations; picking a hit fills the exact code. */
function OperationSearchInput({ value, label, invalid, errorId, onChange }: { value: string; label: string; invalid: boolean; errorId: string; onChange: (patch: Partial<PackageItemForm>) => void }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = useState(false)
  const search = useDebouncedValue(value.trim(), 250)
  const hits = useLaborOperations({ search, categoryId: '', includeInactive: false, page: 1 }, open && search.length >= 2)
  const rows = (hits.data?.data ?? []).slice(0, 6)
  const listId = useId()
  const showList = open && search.length >= 2 && !hits.isLoading
  return (
    <div>
      <Input
        className="min-h-11"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? errorId : undefined}
        placeholder={t('labor.packages.operationSearch')}
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => onChange({ ref: e.target.value, masterPrice: '', masterPriceIsFixed: false })}
      />
      {showList ? <OperationHitList id={listId} rows={rows} value={value} onPick={(op) => { onChange({ ref: op.code, masterPrice: String(op.fixedPriceNet ?? op.hourlyRate), masterPriceIsFixed: op.fixedPriceNet != null }); setOpen(false) }} /> : null}
    </div>
  )
}

/** Visible field label below `sm`; wider screens use the header row. */
function CellLabel({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="block text-xs text-muted-foreground sm:hidden" aria-hidden="true">
        {text}
      </span>
      {children}
    </div>
  )
}

function RefField({ item, error, errorId, onChange }: { item: PackageItemForm; error?: string; errorId: string; onChange: (patch: Partial<PackageItemForm>) => void }) {
  const { t } = useTranslation('settings')
  const refLabel = item.type === 'PART' ? t('labor.packages.partSku') : t('labor.packages.operationCode')
  if (item.type === 'LABOR') {
    return <OperationSearchInput value={item.ref} label={refLabel} invalid={Boolean(error)} errorId={errorId} onChange={onChange} />
  }
  const isText = item.type === 'TEXT'
  const label = isText ? t('labor.packages.textLabel') : refLabel
  return (
    <Input
      className="min-h-11"
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      placeholder={label}
      value={isText ? item.description : item.ref}
      onChange={(e) => onChange(isText ? { description: e.target.value } : { ref: e.target.value })}
    />
  )
}

function AmountFields({ item, onChange }: { item: PackageItemForm; onChange: (patch: Partial<PackageItemForm>) => void }) {
  const { t } = useTranslation('settings')
  const disabled = item.type === 'TEXT'
  return (
    <>
      <CellLabel text={t('labor.packages.quantity')}>
        <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.quantity')} disabled={disabled} value={item.quantity} onChange={(e) => onChange({ quantity: e.target.value })} />
      </CellLabel>
      <CellLabel text={t('labor.packages.unitPrice')}>
        <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.unitPrice')} placeholder={item.masterPrice} disabled={disabled} value={item.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} />
      </CellLabel>
    </>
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
  const errorId = useId()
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
        <RefField item={item} error={error} errorId={errorId} onChange={onChange} />
        <AmountFields item={item} onChange={onChange} />
        <Button type="button" variant="outline" className="min-h-11" onClick={onRemove}>
          {t('labor.packages.removeItem')}
        </Button>
      </div>
      {error ? (
        <p id={errorId} className="text-sm text-destructive" role="alert" data-testid="package-item-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
